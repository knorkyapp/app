//! Sorting a failed op into the op's own fault (rejected for good, with a
//! code) or the database's (the request fails and the client retries it).

/// Why an op did not apply.
pub(crate) enum Failure {
    Rejected { code: u16, reason: String },
    Transient(sqlx::Error),
}

impl Failure {
    pub(crate) fn another_users_row() -> Failure {
        Failure::Rejected {
            code: 403,
            reason: "the row belongs to another user".to_string(),
        }
    }
}

impl From<sqlx::Error> for Failure {
    fn from(err: sqlx::Error) -> Self {
        let sqlx::Error::Database(db) = &err else {
            return Failure::Transient(err);
        };
        let sqlstate = db.code().map(|code| code.into_owned()).unwrap_or_default();
        let reason = db.message().lines().next().unwrap_or_default().to_string();
        match rejection_code(&sqlstate) {
            Some(code) => Failure::Rejected { code, reason },
            None => Failure::Transient(err),
        }
    }
}

/// SQLSTATEs (by prefix) that say nothing about the op itself — a lost
/// connection, a broken transaction, a deadlock or serialization failure, a
/// lock that could not be taken, exhausted resources, a cancelled statement,
/// an internal error. Rejecting the op for one of these would drop the
/// user's change permanently; failing the request makes the client retry.
const TRANSIENT_SQLSTATES: [&str; 8] = ["08", "25", "40", "53", "55P03", "57", "58", "XX"];

pub(crate) fn is_transient(sqlstate: &str) -> bool {
    TRANSIENT_SQLSTATES
        .iter()
        .any(|prefix| sqlstate.starts_with(prefix))
}

/// The result code for an op Postgres refused with `sqlstate`, or `None`
/// when the refusal is transient.
fn rejection_code(sqlstate: &str) -> Option<u16> {
    if is_transient(sqlstate) {
        None
    } else if sqlstate == "23505" {
        Some(409)
    } else {
        Some(400)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unique_violations_conflict_and_other_op_errors_are_bad_requests() {
        assert_eq!(rejection_code("23505"), Some(409));
        assert_eq!(rejection_code("23502"), Some(400)); // not_null_violation
        assert_eq!(rejection_code("22021"), Some(400)); // character_not_in_repertoire
        assert_eq!(rejection_code("22P02"), Some(400)); // invalid_text_representation
        assert_eq!(rejection_code("55000"), Some(400)); // object_not_in_prerequisite_state
    }

    #[test]
    fn database_trouble_is_transient() {
        for sqlstate in [
            "08006", "25P02", "40001", "40P01", "53300", "55P03", "57014", "58030", "XX000",
        ] {
            assert_eq!(rejection_code(sqlstate), None, "{sqlstate}");
        }
    }
}
