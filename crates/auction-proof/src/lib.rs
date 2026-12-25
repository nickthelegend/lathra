//! The proof behind a sealed auction on Lathra: these commitments hold bids between 0 and the stake, this seat has the highest and this is
//! the second highest or the reserve. It tells nothing else. The rules stand in `circuits/auction.circom`; the contract that checks the
//! proof is `contracts/proven-auction`.
//!
//! The proof is made in here, so the bids don't leave this process: `wires.rs` runs circom's own program for the circuit, `zkey.rs` reads the key
//! snarkjs made, and `Prover::prove` is Groth16's arithmetic. A mistake in here can't make a wrong result pass: the contract checks every proof.
mod wires;
mod zkey;

use ark_bn254::{Bn254, Fq, Fr, G1Affine, G1Projective, G2Affine, G2Projective};
use ark_ec::{pairing::Pairing, AffineRepr, CurveGroup, VariableBaseMSM};
use ark_ff::{BigInteger, FftField, One, PrimeField, UniformRand, Zero};
use ark_poly::{EvaluationDomain, Radix2EvaluationDomain};
use light_poseidon::{Poseidon, PoseidonHasher};
use rand::rngs::OsRng;

/// "lathra/bid/v1": what makes this commitment different from any other use of the same hash
pub const DOMAIN: &[u8] = b"lathra/bid/v1";
pub const BIDDERS: usize = 5;
pub type Bytes32 = [u8; 32];

/// What a bidder committed to, opened.
#[derive(Clone)]
pub struct Bid {
    /// stroops; 0 passes
    pub amount: u64,
    pub blinding: Bytes32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Claim {
    /// a seat, or 0: not sold
    pub winner: u32,
    pub price: u64,
}

fn field(b: &Bytes32) -> Result<Fr, String> {
    let x = Fr::from_be_bytes_mod_order(b);
    if x.into_bigint().to_bytes_be() != b {
        return Err("this number is not smaller than the field".into());
    }
    Ok(x)
}

/// Poseidon(domain, session, seat, bid, blinding)
fn commit(session: Fr, seat: u32, bid: u64, blinding: Fr) -> Fr {
    let all = [Fr::from_be_bytes_mod_order(DOMAIN), session, Fr::from(seat), Fr::from(bid), blinding];
    Poseidon::<Fr>::new_circom(5).and_then(|mut p| p.hash(&all)).expect("five inputs")
}
pub fn commitment(session: &Bytes32, seat: u32, bid: &Bid) -> Result<Bytes32, String> {
    let c = commit(field(session)?, seat, bid.amount, field(&bid.blinding)?);
    Ok(c.into_bigint().to_bytes_be().try_into().unwrap())
}

/// The rules. `bids[0]` is seat 1's.
pub fn hammer(bids: &[u64], reserve: u64) -> Claim {
    let mut good: Vec<(u64, u32)> = bids.iter().zip(1..).map(|(b, seat)| (*b, seat)).filter(|(b, _)| *b > 0 && *b >= reserve).collect();
    good.sort_by_key(|&(bid, seat)| (std::cmp::Reverse(bid), seat));
    match good.as_slice() {
        [] => Claim { winner: 0, price: 0 },
        [(_, seat)] => Claim { winner: *seat, price: reserve },
        [(_, seat), (second, _), ..] => Claim { winner: *seat, price: *second },
    }
}

pub struct Prover {
    program: wires::Program,
    key: zkey::Key,
}

struct Proof {
    a: G1Affine,
    b: G2Affine,
    c: G1Affine,
}

impl Prover {
    /// With the key that is in this repository, the same the contract has.
    pub fn ours() -> Self {
        Prover::new(include_bytes!("../key/auction.wasm"), include_bytes!("../key/auction.zkey")).expect("circuits/test/key.test.mjs checks these files")
    }

    /// circom's program for the circuit and snarkjs' proving key.
    pub fn new(wasm: &[u8], zkey: &[u8]) -> Result<Self, String> {
        Ok(Prover { program: wires::Program::new(wasm)?, key: zkey::Key::read(zkey)? })
    }

    /// Proves what the rules make of these bids. An `Err` if there is no proof, because a bid is above the stake.
    pub fn end(&self, session: &Bytes32, stake: u64, reserve: u64, bids: &[Bid]) -> Result<(Claim, [u8; 256]), String> {
        let claim = hammer(&bids.iter().map(|b| b.amount).collect::<Vec<_>>(), reserve);
        let proof = self.prove(session, stake, reserve, bids, &claim)?;
        Ok((claim, proof))
    }

    /// The proof as the contract takes it: A, B, C, 256 bytes. An `Err` if `claim` is not what the rules make of these bids.
    pub fn prove(&self, session: &Bytes32, stake: u64, reserve: u64, bids: &[Bid], claim: &Claim) -> Result<[u8; 256], String> {
        if !(1..=BIDDERS).contains(&bids.len()) {
            return Err(format!("1 to {BIDDERS} bidders"));
        }
        let session = field(session)?;
        let mut commitment = [Fr::zero(); BIDDERS];
        let mut bid = [Fr::zero(); BIDDERS];
        let mut blinding = [Fr::zero(); BIDDERS];
        for (i, b) in bids.iter().enumerate() {
            (bid[i], blinding[i]) = (Fr::from(b.amount), field(&b.blinding)?);
            commitment[i] = commit(session, i as u32 + 1, b.amount, blinding[i]);
        }
        let wires = self.program.run(&[
            ("session", &[session]),
            ("players", &[Fr::from(bids.len() as u64 + 1)]),
            ("commitment", &commitment),
            ("stake", &[Fr::from(stake)]),
            ("reserve", &[Fr::from(reserve)]),
            ("winner", &[Fr::from(claim.winner)]),
            ("price", &[Fr::from(claim.price)]),
            ("bid", &bid),
            ("blinding", &blinding),
        ])?;
        let proof = self.groth16(&wires, Fr::rand(&mut OsRng), Fr::rand(&mut OsRng))?;
        if !self.holds(&wires[1..=self.key.public], &proof) {
            return Err("the proof that was made here does not hold".into());
        }
        Ok(proof.bytes())
    }

    /// Groth16 as snarkjs does it: the quotient's values on the odd points of a domain twice as large, for which the key has its points `h`.
    fn groth16(&self, w: &[Fr], r: Fr, s: Fr) -> Result<Proof, String> {
        let k = &self.key;
        if w.len() != k.wires {
            return Err("the proving key belongs to another circuit".into());
        }
        let domain = Radix2EvaluationDomain::<Fr>::new(k.domain).filter(|d| d.size() == k.domain).ok_or("the key's size is no power of two")?;
        let (mut a, mut b) = (vec![Fr::zero(); k.domain], vec![Fr::zero(); k.domain]);
        for (in_b, row, wire, times) in &k.rows {
            let to = if *in_b { &mut b } else { &mut a };
            to[*row] += *times * w[*wire];
        }
        let c: Vec<Fr> = a.iter().zip(&b).map(|(a, b)| *a * b).collect();
        let root = Fr::get_root_of_unity(2 * k.domain as u64).ok_or("the key is too large")?;
        let odd = |mut v: Vec<Fr>| {
            domain.ifft_in_place(&mut v);
            let mut at = Fr::one();
            for x in &mut v {
                *x *= at;
                at *= root;
            }
            domain.fft_in_place(&mut v);
            v
        };
        let (a, b, c) = (odd(a), odd(b), odd(c));
        let h: Vec<Fr> = a.iter().zip(&b).zip(&c).map(|((a, b), c)| *a * b - c).collect();

        let g1 = |points: &[G1Affine], by: &[Fr]| G1Projective::msm(points, by).map_err(|_| "the proving key belongs to another circuit".to_string());
        let g2 = G2Projective::msm(&k.b2, w).map_err(|_| "the proving key belongs to another circuit".to_string())?;
        let pa = g1(&k.a, w)? + k.alpha1 + k.delta1 * r;
        let pb = g2 + k.beta2 + k.delta2 * s;
        let pb1 = g1(&k.b1, w)? + k.beta1 + k.delta1 * s;
        let pc = g1(&k.c, &w[k.public + 1..])? + g1(&k.h, &h)? + pa * s + pb1 * r - k.delta1 * (r * s);
        Ok(Proof { a: pa.into_affine(), b: pb.into_affine(), c: pc.into_affine() })
    }

    /// The same check as the contract's.
    fn holds(&self, public: &[Fr], p: &Proof) -> bool {
        let k = &self.key;
        let sum = public.iter().zip(&k.ic[1..]).fold(k.ic[0].into_group(), |sum, (x, ic)| sum + *ic * x).into_affine();
        Bn254::multi_pairing([-p.a, k.alpha1, sum, p.c], [p.b, k.beta2, k.gamma2, k.delta2]).0.is_one()
    }
}

impl Proof {
    fn bytes(&self) -> [u8; 256] {
        let be = |x: Fq| x.into_bigint().to_bytes_be();
        let (bx, by) = (self.b.x, self.b.y);
        let all = [self.a.x, self.a.y, bx.c1, bx.c0, by.c1, by.c0, self.c.x, self.c.y];
        all.into_iter().flat_map(be).collect::<Vec<_>>().try_into().unwrap()
    }
}
