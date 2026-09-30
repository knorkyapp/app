//! Unit tests for `oidc.rs`, kept in their own file (see the `#[path]`
//! module declaration there).

use jsonwebtoken::jwk::{
    CommonParameters, EllipticCurveKeyParameters, EllipticCurveKeyType, KeyAlgorithm,
    RSAKeyParameters, RSAKeyType,
};

use super::*;

fn ec_jwk(curve: EllipticCurve, declared_alg: Option<KeyAlgorithm>) -> Jwk {
    Jwk {
        common: CommonParameters {
            key_algorithm: declared_alg,
            ..Default::default()
        },
        algorithm: AlgorithmParameters::EllipticCurve(EllipticCurveKeyParameters {
            key_type: EllipticCurveKeyType::EC,
            curve,
            x: "x".to_string(),
            y: "y".to_string(),
        }),
    }
}

fn rsa_jwk(declared_alg: Option<KeyAlgorithm>) -> Jwk {
    Jwk {
        common: CommonParameters {
            key_algorithm: declared_alg,
            ..Default::default()
        },
        algorithm: AlgorithmParameters::RSA(RSAKeyParameters {
            key_type: RSAKeyType::RSA,
            n: "n".to_string(),
            e: "e".to_string(),
        }),
    }
}

#[test]
fn a_p256_key_with_no_declared_alg_derives_es256() {
    let algorithm =
        algorithm_for_jwk(&ec_jwk(EllipticCurve::P256, None)).expect("P-256 derives ES256");
    assert_eq!(algorithm, Algorithm::ES256);
}

#[test]
fn a_p384_key_with_no_declared_alg_derives_es384() {
    let algorithm =
        algorithm_for_jwk(&ec_jwk(EllipticCurve::P384, None)).expect("P-384 derives ES384");
    assert_eq!(algorithm, Algorithm::ES384);
}

#[test]
fn an_rsa_key_with_no_declared_alg_derives_rs256() {
    let algorithm = algorithm_for_jwk(&rsa_jwk(None)).expect("an RSA key derives RS256");
    assert_eq!(algorithm, Algorithm::RS256);
}

#[test]
fn a_declared_alg_wins_over_the_derived_one() {
    // Real Logto JWKS entries do declare `alg`; a P-256 key (which would
    // otherwise derive ES256) declaring ES384 must use ES384.
    let algorithm = algorithm_for_jwk(&ec_jwk(EllipticCurve::P256, Some(KeyAlgorithm::ES384)))
        .expect("a declared ES384 is on the allow-list");
    assert_eq!(algorithm, Algorithm::ES384);
}

#[test]
fn a_declared_hs256_is_not_allowed_even_on_an_otherwise_ec_shaped_jwk() {
    let err =
        algorithm_for_jwk(&ec_jwk(EllipticCurve::P256, Some(KeyAlgorithm::HS256))).unwrap_err();
    assert!(matches!(err, AuthError::Invalid(_)));
}

#[test]
fn a_declared_eddsa_is_not_allowed() {
    let err =
        algorithm_for_jwk(&ec_jwk(EllipticCurve::P256, Some(KeyAlgorithm::EdDSA))).unwrap_err();
    assert!(matches!(err, AuthError::Invalid(_)));
}

#[test]
fn a_p521_curve_with_no_declared_alg_is_rejected() {
    let err = algorithm_for_jwk(&ec_jwk(EllipticCurve::P521, None)).unwrap_err();
    assert!(matches!(err, AuthError::Invalid(_)));
}

#[test]
fn the_default_refetch_cooldown_is_ten_seconds() {
    // Pinned directly: every test of the cooldown's behaviour injects its
    // own short duration rather than waiting out the real default.
    assert_eq!(DEFAULT_REFETCH_COOLDOWN, Duration::from_secs(10));
}

#[test]
fn rewrite_origin_is_a_no_op_without_a_fetch_base() {
    let url = rewrite_origin("https://issuer.example/oidc/jwks", None).unwrap();
    assert_eq!(url, "https://issuer.example/oidc/jwks");
}

#[test]
fn rewrite_origin_keeps_the_path_and_query_but_swaps_the_origin() {
    let url = rewrite_origin(
        "https://issuer.example/oidc/jwks?x=1",
        Some("http://internal-host:9000"),
    )
    .unwrap();
    assert_eq!(url, "http://internal-host:9000/oidc/jwks?x=1");
}

#[test]
fn a_jwk_with_no_declared_use_is_a_signing_key() {
    assert!(is_signing_key(&ec_jwk(EllipticCurve::P256, None)));
}

#[test]
fn a_jwk_declaring_signature_use_is_a_signing_key() {
    let mut jwk = ec_jwk(EllipticCurve::P256, None);
    jwk.common.public_key_use = Some(PublicKeyUse::Signature);
    assert!(is_signing_key(&jwk));
}

#[test]
fn a_jwk_declaring_encryption_use_is_not_a_signing_key() {
    let mut jwk = ec_jwk(EllipticCurve::P256, None);
    jwk.common.public_key_use = Some(PublicKeyUse::Encryption);
    assert!(!is_signing_key(&jwk));
}
