//! What the Linear proxy lets through: queries only. The app only ever reads
//! from Linear, so a mutation or subscription sent here was not sent by the
//! app — but by someone holding a stolen session, who could otherwise act in
//! Linear as that user without ever seeing the key.

/// Whether `document` only reads: no `mutation` or `subscription` anywhere
/// outside a string or a comment. Deliberately blunt — a field that happened
/// to be named `mutation` would be refused too, which costs nothing here.
pub fn is_read_only(document: &str) -> bool {
    let code = without_strings_and_comments(document);
    !code.trim().is_empty()
        && !code
            .split(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
            .any(|word| word == "mutation" || word == "subscription")
}

/// The document with every string, block string and comment blanked out.
fn without_strings_and_comments(document: &str) -> String {
    let mut out = String::with_capacity(document.len());
    let mut rest = document;
    while let Some(c) = rest.chars().next() {
        if let Some(after) = rest.strip_prefix("\"\"\"") {
            // a block string ends at the next unescaped """
            let mut end = 0;
            loop {
                match after[end..].find("\"\"\"") {
                    Some(i) if after[..end + i].ends_with('\\') => end += i + 3,
                    Some(i) => {
                        rest = &after[end + i + 3..];
                        break;
                    }
                    None => {
                        rest = "";
                        break;
                    }
                }
            }
            out.push(' ');
        } else if c == '"' {
            let mut chars = rest[1..].char_indices();
            let mut end = rest.len();
            while let Some((i, ch)) = chars.next() {
                match ch {
                    '\\' => {
                        chars.next();
                    }
                    '"' | '\n' => {
                        end = 1 + i + 1;
                        break;
                    }
                    _ => {}
                }
            }
            rest = &rest[end.min(rest.len())..];
            out.push(' ');
        } else if c == '#' {
            rest = rest.find('\n').map_or("", |i| &rest[i..]);
        } else {
            out.push(c);
            rest = &rest[c.len_utf8()..];
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::is_read_only;

    #[test]
    fn the_apps_own_queries_pass() {
        assert!(is_read_only("{ viewer { id name } }"));
        assert!(is_read_only(
            "query SearchIssues($term: String!) { searchIssues(term: $term, first: 25) { nodes { id } } }"
        ));
    }

    #[test]
    fn mutations_and_subscriptions_are_refused() {
        assert!(!is_read_only(
            "mutation { webhookCreate(input: {}) { success } }"
        ));
        assert!(!is_read_only("subscription { issueUpdated { id } }"));
        assert!(!is_read_only("query A { viewer { id } }\nmutation B { x }"));
        assert!(!is_read_only("{ a { id } } mutation{x}"));
    }

    #[test]
    fn the_words_inside_strings_and_comments_do_not_count() {
        assert!(is_read_only(
            r#"{ searchIssues(term: "mutation") { nodes { id } } }"#
        ));
        assert!(is_read_only("# no mutation here\n{ viewer { id } }"));
        assert!(is_read_only(
            r#"{ a(t: """subscription "quoted" \""" still""") { id } }"#
        ));
    }

    #[test]
    fn a_string_cannot_hide_a_mutation_after_it() {
        assert!(!is_read_only(r#"{ a(t: "x\"y") { id } } mutation { b }"#));
        assert!(!is_read_only("{ a(t: \"open\n) } mutation { b }"));
    }

    #[test]
    fn an_empty_document_is_refused() {
        assert!(!is_read_only("  # only a comment"));
        assert!(!is_read_only(""));
    }
}
