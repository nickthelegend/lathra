// SPDX-License-Identifier: MIT
pragma circom 2.2.3;

include "poseidon_constants.circom";

// Poseidon of five field elements, the same function as poseidon-lite's `poseidon5` and circomlib's `Poseidon(5)`.
// Written as the paper says it: add the constants, x^5, multiply by the matrix.
template Poseidon5() {
    signal input in[5];
    signal output out;

    var T = 6, FULL = 8, PARTIAL = 60;
    var ROUNDS = FULL + PARTIAL;
    var C[T * ROUNDS] = POSEIDON5_C();
    var M[T][T] = POSEIDON5_M();

    signal x2[ROUNDS][T];
    signal x4[ROUNDS][T];
    signal x5[ROUNDS][T];
    // a name for the state after each round keeps the sums short, because PLONK pays for every addition
    signal after[ROUNDS][T];

    var state[T];
    state[0] = 0;
    for (var i = 0; i < 5; i++) state[i + 1] = in[i];

    for (var r = 0; r < ROUNDS; r++) {
        var full = r < FULL / 2 || r >= FULL / 2 + PARTIAL;
        for (var i = 0; i < T; i++) {
            state[i] += C[r * T + i];
            if (full || i == 0) {
                x2[r][i] <== state[i] * state[i];
                x4[r][i] <== x2[r][i] * x2[r][i];
                x5[r][i] <== x4[r][i] * state[i];
                state[i] = x5[r][i];
            } else {
                // a partial round: these are not raised, and the signals only have to have a value
                x2[r][i] <== 0;
                x4[r][i] <== 0;
                x5[r][i] <== 0;
            }
        }
        for (var i = 0; i < T; i++) {
            var sum = 0;
            for (var j = 0; j < T; j++) sum += M[i][j] * state[j];
            after[r][i] <== sum;
        }
        for (var i = 0; i < T; i++) state[i] = after[r][i];
    }
    out <== state[0];
}
