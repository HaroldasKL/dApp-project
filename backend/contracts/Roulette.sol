// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {VRFConsumerBaseV2Plus} from "@chainlink/contracts/src/v0.8/vrf/VRFConsumerBaseV2Plus.sol";
import {VRFV2PlusClient} from "@chainlink/contracts/src/v0.8/vrf/libraries/VRFV2PlusClient.sol";

/// @title On-chain European roulette with Chainlink VRF v2.5 randomness
/// @notice Players place one or more chips per spin, Chainlink VRF picks the
///         winning number (0-36), winnings are credited and withdrawn by the player.
/// @dev Owner (the "house") funds the bank. Every spin reserves its worst-case
///      payout, so the contract can always pay every pending spin and every winner.
contract Roulette is VRFConsumerBaseV2Plus {
    // ---------------------------------------------------------------- types

    enum BetType {
        Straight, // one number 0-36, value = the number          pays 35:1
        Red, //                                                   pays  1:1
        Black, //                                                 pays  1:1
        Odd, //                                                   pays  1:1
        Even, //                                                  pays  1:1
        Low, // 1-18                                              pays  1:1
        High, // 19-36                                            pays  1:1
        Dozen, // value 0 = 1-12, 1 = 13-24, 2 = 25-36            pays  2:1
        Column // value 0 = 1,4,..,34  1 = 2,5,..,35  2 = 3,6,..,36  pays 2:1
    }

    /// One chip on the table. Packs into a single storage slot.
    struct Bet {
        BetType betType;
        uint8 value; // only used by Straight, Dozen and Column
        uint96 amount; // stake in wei
    }

    enum SpinStatus {
        None,
        Pending,
        Resolved,
        Refunded
    }

    struct Spin {
        address player;
        SpinStatus status;
        uint8 result; // winning number, valid once Resolved
        uint40 placedAt; // timestamp, used for the refund timeout
        uint256 totalStake;
        uint256 maxPayout; // worst case for the house, reserved until resolved
        uint256 payout; // what the player actually won (stake included)
        Bet[] bets;
    }

    // ---------------------------------------------------------------- constants

    uint8 public constant MAX_BETS_PER_SPIN = 10;
    /// If VRF has not answered after this long, the player can take the stake back.
    uint256 public constant SPIN_TIMEOUT = 1 hours;
    /// Bit n is set when number n is red.
    uint256 private constant RED_MASK = 0x154AAD52AA;

    // ---------------------------------------------------------------- VRF config

    bytes32 public keyHash;
    uint256 public subscriptionId;
    uint32 public callbackGasLimit;
    uint16 public requestConfirmations;
    bool public nativePayment; // pay VRF with Sepolia ETH (true) or LINK (false)

    // ---------------------------------------------------------------- state

    uint256 public minBet;
    uint256 public maxBet;
    bool public paused;

    /// Sum of maxPayout of all pending spins.
    uint256 public lockedForSpins;
    /// Sum of all winnings players have not withdrawn yet.
    uint256 public totalOwedToPlayers;
    /// Winnings (and refunds) waiting to be withdrawn, per player.
    mapping(address => uint256) public winnings;

    mapping(uint256 requestId => Spin) private spins;

    // ---------------------------------------------------------------- events

    event SpinRequested(uint256 indexed requestId, address indexed player, uint256 totalStake, Bet[] bets);
    event SpinResolved(uint256 indexed requestId, address indexed player, uint8 result, uint256 payout);
    event SpinRefunded(uint256 indexed requestId, address indexed player, uint256 amount);
    event Withdrawn(address indexed player, uint256 amount);
    event HouseFunded(address indexed from, uint256 amount);
    event HouseWithdrawn(address indexed to, uint256 amount);
    event LimitsChanged(uint256 minBet, uint256 maxBet);
    event PausedChanged(bool paused);
    event VrfConfigChanged(bytes32 keyHash, uint256 subscriptionId, uint32 callbackGasLimit, uint16 requestConfirmations, bool nativePayment);

    // ---------------------------------------------------------------- errors

    error GamePaused();
    error WrongBetCount();
    error BetOutOfLimits(uint256 index);
    error InvalidBetValue(uint256 index);
    error StakeMismatch(uint256 sent, uint256 expected);
    error BankTooSmall(uint256 needed, uint256 available);
    error SpinNotPending();
    error NotYourSpin();
    error TooEarlyForRefund(uint256 refundableAt);
    error NothingToWithdraw();
    error TransferFailed();
    error InvalidLimits();

    // ---------------------------------------------------------------- setup

    constructor(
        address vrfCoordinator,
        bytes32 _keyHash,
        uint256 _subscriptionId,
        bool _nativePayment,
        uint256 _minBet,
        uint256 _maxBet
    ) VRFConsumerBaseV2Plus(vrfCoordinator) {
        _setVrfConfig(_keyHash, _subscriptionId, 300_000, 3, _nativePayment);
        _setLimits(_minBet, _maxBet);
    }

    // ---------------------------------------------------------------- player

    /// @notice Place one or more chips and spin the wheel. msg.value must equal the sum of all chips.
    /// @return requestId the id of this spin (the Chainlink VRF request id)
    function placeBet(Bet[] calldata bets) external payable returns (uint256 requestId) {
        if (paused) revert GamePaused();
        if (bets.length == 0 || bets.length > MAX_BETS_PER_SPIN) revert WrongBetCount();

        uint256 total;
        uint256 maxPayout;
        for (uint256 i; i < bets.length; ++i) {
            Bet calldata b = bets[i];
            if (b.amount < minBet || b.amount > maxBet) revert BetOutOfLimits(i);
            if (!_validValue(b.betType, b.value)) revert InvalidBetValue(i);
            total += b.amount;
            maxPayout += uint256(b.amount) * _multiplier(b.betType);
        }
        if (msg.value != total) revert StakeMismatch(msg.value, total);

        // msg.value is already part of the balance, and maxPayout includes the stake.
        uint256 available = availableBank();
        if (maxPayout > available) revert BankTooSmall(maxPayout, available);
        lockedForSpins += maxPayout;

        requestId = s_vrfCoordinator.requestRandomWords(
            VRFV2PlusClient.RandomWordsRequest({
                keyHash: keyHash,
                subId: subscriptionId,
                requestConfirmations: requestConfirmations,
                callbackGasLimit: callbackGasLimit,
                numWords: 1,
                extraArgs: VRFV2PlusClient._argsToBytes(VRFV2PlusClient.ExtraArgsV1({nativePayment: nativePayment}))
            })
        );

        Spin storage s = spins[requestId];
        s.player = msg.sender;
        s.status = SpinStatus.Pending;
        s.placedAt = uint40(block.timestamp);
        s.totalStake = total;
        s.maxPayout = maxPayout;
        for (uint256 i; i < bets.length; ++i) {
            s.bets.push(bets[i]);
        }

        emit SpinRequested(requestId, msg.sender, total, bets);
    }

    /// @notice Withdraw everything you have won (or got refunded).
    function withdraw() external {
        uint256 amount = winnings[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        // effects before the external call (checks-effects-interactions, blocks re-entrancy)
        winnings[msg.sender] = 0;
        totalOwedToPlayers -= amount;
        emit Withdrawn(msg.sender, amount);
        (bool ok,) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    /// @notice Safety net: if Chainlink never answers (e.g. subscription ran out of funds),
    ///         the player can get the stake back after SPIN_TIMEOUT.
    function refundStuckSpin(uint256 requestId) external {
        Spin storage s = spins[requestId];
        if (s.status != SpinStatus.Pending) revert SpinNotPending();
        if (s.player != msg.sender) revert NotYourSpin();
        uint256 refundableAt = uint256(s.placedAt) + SPIN_TIMEOUT;
        if (block.timestamp < refundableAt) revert TooEarlyForRefund(refundableAt);

        s.status = SpinStatus.Refunded;
        lockedForSpins -= s.maxPayout;
        winnings[msg.sender] += s.totalStake;
        totalOwedToPlayers += s.totalStake;
        emit SpinRefunded(requestId, msg.sender, s.totalStake);
    }

    // ---------------------------------------------------------------- VRF callback

    /// @dev Called by the VRF coordinator (checked in rawFulfillRandomWords). Must not revert,
    ///      otherwise Chainlink will not retry and the spin would stay pending.
    function fulfillRandomWords(uint256 requestId, uint256[] calldata randomWords) internal override {
        Spin storage s = spins[requestId];
        if (s.status != SpinStatus.Pending) return; // unknown, or already refunded

        uint8 result = uint8(randomWords[0] % 37);
        uint256 payout;
        uint256 n = s.bets.length;
        for (uint256 i; i < n; ++i) {
            Bet memory b = s.bets[i];
            if (_wins(b.betType, b.value, result)) payout += uint256(b.amount) * _multiplier(b.betType);
        }

        s.status = SpinStatus.Resolved;
        s.result = result;
        s.payout = payout;
        lockedForSpins -= s.maxPayout;
        if (payout > 0) {
            winnings[s.player] += payout;
            totalOwedToPlayers += payout;
        }
        emit SpinResolved(requestId, s.player, result, payout);
    }

    // ---------------------------------------------------------------- house (owner)

    /// @notice Anyone can add money to the bank; normally the owner does.
    function fundHouse() external payable {
        emit HouseFunded(msg.sender, msg.value);
    }

    receive() external payable {
        emit HouseFunded(msg.sender, msg.value);
    }

    /// @notice Owner takes profit out. Can never touch money reserved for players.
    function withdrawHouse(uint256 amount) external onlyOwner {
        uint256 available = availableBank();
        if (amount > available) revert BankTooSmall(amount, available);
        emit HouseWithdrawn(msg.sender, amount);
        (bool ok,) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    function setLimits(uint256 _minBet, uint256 _maxBet) external onlyOwner {
        _setLimits(_minBet, _maxBet);
    }

    function setPaused(bool _paused) external onlyOwner {
        paused = _paused;
        emit PausedChanged(_paused);
    }

    function setVrfConfig(
        bytes32 _keyHash,
        uint256 _subscriptionId,
        uint32 _callbackGasLimit,
        uint16 _requestConfirmations,
        bool _nativePayment
    ) external onlyOwner {
        _setVrfConfig(_keyHash, _subscriptionId, _callbackGasLimit, _requestConfirmations, _nativePayment);
    }

    // ---------------------------------------------------------------- views

    /// @notice Money the house can still risk (or withdraw).
    function availableBank() public view returns (uint256) {
        return address(this).balance - lockedForSpins - totalOwedToPlayers;
    }

    function getSpin(uint256 requestId) external view returns (Spin memory) {
        return spins[requestId];
    }

    function isRed(uint8 number) public pure returns (bool) {
        return number <= 36 && (RED_MASK >> number) & 1 == 1;
    }

    /// @notice Total returned for a winning chip of `amount` (stake included).
    function payoutFor(BetType betType, uint256 amount) external pure returns (uint256) {
        return amount * _multiplier(betType);
    }

    // ---------------------------------------------------------------- internal

    function _multiplier(BetType t) internal pure returns (uint256) {
        if (t == BetType.Straight) return 36;
        if (t == BetType.Dozen || t == BetType.Column) return 3;
        return 2;
    }

    function _validValue(BetType t, uint8 value) internal pure returns (bool) {
        if (t == BetType.Straight) return value <= 36;
        if (t == BetType.Dozen || t == BetType.Column) return value <= 2;
        return value == 0;
    }

    /// @dev 0 (green) loses every bet except a Straight on 0.
    function _wins(BetType t, uint8 value, uint8 r) internal pure returns (bool) {
        if (t == BetType.Straight) return r == value;
        if (r == 0) return false;
        if (t == BetType.Red) return isRed(r);
        if (t == BetType.Black) return !isRed(r);
        if (t == BetType.Odd) return r % 2 == 1;
        if (t == BetType.Even) return r % 2 == 0;
        if (t == BetType.Low) return r <= 18;
        if (t == BetType.High) return r >= 19;
        if (t == BetType.Dozen) return (r - 1) / 12 == value;
        return (r - 1) % 3 == value; // Column
    }

    function _setLimits(uint256 _minBet, uint256 _maxBet) internal {
        if (_minBet == 0 || _minBet > _maxBet || _maxBet > type(uint96).max) revert InvalidLimits();
        minBet = _minBet;
        maxBet = _maxBet;
        emit LimitsChanged(_minBet, _maxBet);
    }

    function _setVrfConfig(
        bytes32 _keyHash,
        uint256 _subscriptionId,
        uint32 _callbackGasLimit,
        uint16 _requestConfirmations,
        bool _nativePayment
    ) internal {
        keyHash = _keyHash;
        subscriptionId = _subscriptionId;
        callbackGasLimit = _callbackGasLimit;
        requestConfirmations = _requestConfirmations;
        nativePayment = _nativePayment;
        emit VrfConfigChanged(_keyHash, _subscriptionId, _callbackGasLimit, _requestConfirmations, _nativePayment);
    }
}
