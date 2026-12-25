// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Nivesh Gajengi
pragma circom 2.2.3;

include "bits.circom";
include "poseidon.circom";

// The end of a sealed auction, without the bids.
//
// Seat 0 sells, the seats after it bid once. This proves: whoever made it knows a bid and a blinding number behind every
// commitment, every bid is between 0 and the stake, and `winner` and `price` are what the rules make of those bids:
//   - a bid counts if it is not 0 (0 is a pass) and not below the reserve;
//   - the highest one wins, and of equal ones that of the lowest seat;
//   - the winner pays the second highest one that counts, or the reserve if there is none;
//   - if none counts, nothing is sold: winner 0, price 0.
// For one set of bids there is exactly one winner and one price, so another pair has no proof.
//
// The contract has to see to it that all public numbers are smaller than the field and that `players` is between 2 and BIDDERS + 1.
template Auction(BIDDERS) {
    var DOMAIN = 0x6c61746872612f6269642f7631; // "lathra/bid/v1"
    var BITS = 64; // stroops

    // public, in this order
    signal input session;             // which session of which contract on which network
    signal input players;             // with the seller
    signal input commitment[BIDDERS]; // of seat 1, 2, ...; 0 where nobody sits
    signal input stake;
    signal input reserve;
    signal input winner;              // a seat, or 0: not sold
    signal input price;
    // secret
    signal input bid[BIDDERS];
    signal input blinding[BIDDERS];

    Range(BITS)(stake);
    Range(BITS)(reserve);
    Range(3)(players);

    signal here[BIDDERS];
    signal hash[BIDDERS];
    signal over[BIDDERS];
    signal low[BIDDERS];
    signal pass[BIDDERS];
    signal counts[BIDDERS];
    signal value[BIDDERS];
    signal first[BIDDERS];
    signal other[BIDDERS];
    signal kept[BIDDERS];

    // after each seat: the highest bid so far, whose it is, and the second highest
    signal best[BIDDERS + 1];
    signal seat[BIDDERS + 1];
    signal second[BIDDERS + 1];
    best[0] <== 0;
    seat[0] <== 0;
    second[0] <== 0;

    for (var i = 0; i < BIDDERS; i++) {
        // the seat and what it committed to
        here[i] <== Less(3)(i + 1, players);
        hash[i] <== Poseidon5()([DOMAIN, session, i + 1, bid[i], blinding[i]]);
        commitment[i] === here[i] * hash[i];
        (1 - here[i]) * bid[i] === 0;

        // 0 <= bid <= stake
        Range(BITS)(bid[i]);
        over[i] <== Less(BITS)(stake, bid[i]);
        over[i] === 0;

        // does it count?
        low[i] <== Less(BITS)(bid[i], reserve);
        pass[i] <== IsZero()(bid[i]);
        counts[i] <== (1 - low[i]) * (1 - pass[i]);
        value[i] <== counts[i] * bid[i];

        // only a higher one takes the first place, so of equal ones the lowest seat keeps it
        first[i] <== Less(BITS)(best[i], value[i]);
        best[i + 1] <== best[i] + first[i] * (value[i] - best[i]);
        seat[i + 1] <== seat[i] + first[i] * (i + 1 - seat[i]);
        other[i] <== Less(BITS)(second[i], value[i]);
        kept[i] <== second[i] + other[i] * (value[i] - second[i]);
        second[i + 1] <== kept[i] + first[i] * (best[i] - kept[i]);
    }

    signal unsold <== IsZero()(best[BIDDERS]);
    signal alone <== IsZero()(second[BIDDERS]);
    signal due <== second[BIDDERS] + alone * reserve;
    winner === seat[BIDDERS];
    price === (1 - unsold) * due;
}

component main { public [session, players, commitment, stake, reserve, winner, price] } = Auction(5);
