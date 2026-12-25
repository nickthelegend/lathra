//! Reads the proving key snarkjs wrote (`auction.zkey`). Points are pairs of little-endian field elements in Montgomery form, as arkworks
//! keeps them too. https://github.com/iden3/snarkjs/blob/master/src/zkey_utils.js describes the sections.
use ark_bn254::{Fq, Fq2, Fr, G1Affine, G2Affine};
use ark_ff::{BigInt, PrimeField};

pub struct Key {
    pub public: usize,
    pub wires: usize,
    pub domain: usize,
    pub alpha1: G1Affine,
    pub beta1: G1Affine,
    pub beta2: G2Affine,
    pub gamma2: G2Affine,
    pub delta1: G1Affine,
    pub delta2: G2Affine,
    pub ic: Vec<G1Affine>,
    /// in B, which constraint, which wire, times what
    pub rows: Vec<(bool, usize, usize, Fr)>,
    pub a: Vec<G1Affine>,
    pub b1: Vec<G1Affine>,
    pub b2: Vec<G2Affine>,
    pub c: Vec<G1Affine>,
    pub h: Vec<G1Affine>,
}

struct Bytes<'a>(&'a [u8]);

type Read<T> = Result<T, &'static str>;

impl<'a> Bytes<'a> {
    fn take(&mut self, n: usize) -> Read<&'a [u8]> {
        if self.0.len() < n {
            return Err("the proving key ends too early");
        }
        let (now, rest) = self.0.split_at(n);
        self.0 = rest;
        Ok(now)
    }
    fn u32(&mut self) -> Read<usize> {
        Ok(u32::from_le_bytes(self.take(4)?.try_into().unwrap()) as usize)
    }
    fn u64(&mut self) -> Read<usize> {
        Ok(u64::from_le_bytes(self.take(8)?.try_into().unwrap()) as usize)
    }
    fn limbs(&mut self) -> Read<BigInt<4>> {
        let b = self.take(32)?;
        Ok(BigInt(std::array::from_fn(|i| u64::from_le_bytes(b[i * 8..i * 8 + 8].try_into().unwrap()))))
    }
    fn fq(&mut self) -> Read<Fq> {
        Ok(Fq::new_unchecked(self.limbs()?))
    }
    fn g1(&mut self) -> Read<G1Affine> {
        let (x, y) = (self.fq()?, self.fq()?);
        let zero = Fq::from(0);
        let p = if x == zero && y == zero { G1Affine::identity() } else { G1Affine::new_unchecked(x, y) };
        if !p.is_on_curve() {
            return Err("the proving key has a point off the curve");
        }
        Ok(p)
    }
    fn g2(&mut self) -> Read<G2Affine> {
        let (x, y) = (Fq2::new(self.fq()?, self.fq()?), Fq2::new(self.fq()?, self.fq()?));
        let zero = Fq2::from(0);
        let p = if x == zero && y == zero { G2Affine::identity() } else { G2Affine::new_unchecked(x, y) };
        if !p.is_on_curve() {
            return Err("the proving key has a point off the curve");
        }
        Ok(p)
    }
    fn g1s(&mut self, n: usize) -> Read<Vec<G1Affine>> {
        (0..n).map(|_| self.g1()).collect()
    }
}

impl Key {
    pub fn read(file: &[u8]) -> Read<Key> {
        let mut f = Bytes(file);
        if f.take(4)? != b"zkey" || f.u32()? != 1 {
            return Err("this is not a proving key of snarkjs");
        }
        let mut sections: [&[u8]; 11] = [&[]; 11];
        for _ in 0..f.u32()? {
            let (kind, len) = (f.u32()?, f.u64()?);
            let body = f.take(len)?;
            if let Some(s) = sections.get_mut(kind) {
                *s = body;
            }
        }
        let at = |i: usize| Bytes(sections[i]);
        if at(1).u32()? != 1 {
            return Err("the proving key is not for Groth16");
        }
        let mut s = at(2);
        if (s.u32()?, s.limbs()?, s.u32()?, s.limbs()?) != (32, Fq::MODULUS, 32, Fr::MODULUS) {
            return Err("the proving key is not for BN254");
        }
        let (wires, public, domain) = (s.u32()?, s.u32()?, s.u32()?);
        let (alpha1, beta1, beta2, gamma2, delta1, delta2) = (s.g1()?, s.g1()?, s.g2()?, s.g2()?, s.g1()?, s.g2()?);
        let mut s = at(4);
        let rows = (0..s.u32()?)
            .map(|_| {
                let (b, row, wire) = (s.u32()? == 1, s.u32()?, s.u32()?);
                if row >= domain || wire >= wires {
                    return Err("the proving key names a wire it doesn't have");
                }
                // multiplied by Montgomery's factor twice
                Ok((b, row, wire, Fr::new_unchecked(Fr::new_unchecked(s.limbs()?).into_bigint())))
            })
            .collect::<Read<_>>()?;
        let mut b2 = at(7);
        Ok(Key {
            public,
            wires,
            domain,
            alpha1,
            beta1,
            beta2,
            gamma2,
            delta1,
            delta2,
            ic: at(3).g1s(public + 1)?,
            rows,
            a: at(5).g1s(wires)?,
            b1: at(6).g1s(wires)?,
            b2: (0..wires).map(|_| b2.g2()).collect::<Read<_>>()?,
            c: at(8).g1s(wires - public - 1)?,
            h: at(9).g1s(domain)?,
        })
    }
}
