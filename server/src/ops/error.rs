//! Why an operation did not do what was asked, as one plain sentence.
//! Database errors are shown as a generic sentence; whoever answers logs
//! the cause.

/// Why an operation did not do what was asked.
#[derive(Debug)]
pub enum OpError {
    /// No row of this kind with that id in the caller's account (a row of
    /// another user reads exactly the same).
    NotFound(&'static str),
    /// Refused, with the sentence to show as given.
    Refused(String),
    /// The account's plan does not allow it, with the sentence to show.
    PaidPlan(String),
    /// The database failed; logged, shown as a generic sentence.
    Database(sqlx::Error),
}

impl From<sqlx::Error> for OpError {
    fn from(err: sqlx::Error) -> Self {
        OpError::Database(err)
    }
}

impl OpError {
    /// The sentence the caller sees.
    pub fn sentence(&self) -> String {
        match self {
            OpError::NotFound(thing) => format!("No {thing} with that id in your account."),
            OpError::Refused(sentence) | OpError::PaidPlan(sentence) => sentence.clone(),
            OpError::Database(_) => "Could not complete that; please try again.".to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::OpError;

    #[test]
    fn each_error_reads_as_a_plain_sentence() {
        assert_eq!(
            OpError::NotFound("task").sentence(),
            "No task with that id in your account."
        );
        assert_eq!(OpError::Refused("Nope.".to_string()).sentence(), "Nope.");
        assert_eq!(
            OpError::Database(sqlx::Error::PoolTimedOut).sentence(),
            "Could not complete that; please try again."
        );
    }
}
