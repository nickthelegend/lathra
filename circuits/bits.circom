// SPDX-License-Identifier: MIT
pragma circom 2.2.3;

// `in` is a number of N bits. N stays far below 254, so there is only one way to write it.
template Range(N) {
    signal input in;
    signal bit[N];
    var sum = 0;
    for (var i = 0; i < N; i++) {
        bit[i] <-- (in >> i) & 1;
        bit[i] * (bit[i] - 1) === 0;
        sum += bit[i] * (1 << i);
    }
    sum === in;
}

// 1 if a < b, else 0. Both have to be numbers of N bits already.
// b - a - 1 + 2^N lies between 0 and 2^(N+1) - 1, and its highest bit is set exactly if b - a - 1 is not negative.
template Less(N) {
    signal input a;
    signal input b;
    signal output out;
    signal bit[N + 1];
    var x = b - a - 1 + (1 << N);
    var sum = 0;
    for (var i = 0; i <= N; i++) {
        bit[i] <-- (x >> i) & 1;
        bit[i] * (bit[i] - 1) === 0;
        sum += bit[i] * (1 << i);
    }
    sum === x;
    out <== bit[N];
}

// 1 if in is 0, else 0.
template IsZero() {
    signal input in;
    signal output out;
    signal inverse;
    inverse <-- in != 0 ? 1 / in : 0;
    out <== 1 - in * inverse;
    in * out === 0;
}
