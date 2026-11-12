//! Who did it: each way into the server writes as a pseudo-device of its
//! own, so the apps can say "via AI assistant" or "via API", and each one
//! banks and resumes only the timers it started.

use super::{API_DEVICE_ID, ASSISTANT_DEVICE_ID, GUEST_DEVICE_ID};

/// The way a call came in: through the MCP server (an AI assistant), the
/// REST API, or a guest's project link.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Channel {
    Assistant,
    Api,
    /// A guest's project link: adds to-dos and ticks them, never a timer.
    Guest,
}

impl Channel {
    /// Every channel, for the banker.
    pub const ALL: [Channel; 3] = [Channel::Assistant, Channel::Api, Channel::Guest];

    /// The pseudo-device id its writes and running entries carry.
    pub fn device_id(self) -> &'static str {
        match self {
            Channel::Assistant => ASSISTANT_DEVICE_ID,
            Channel::Api => API_DEVICE_ID,
            Channel::Guest => GUEST_DEVICE_ID,
        }
    }

    /// How `started_by` names it in the running timers.
    pub fn started_by(self) -> &'static str {
        match self {
            Channel::Assistant => "ai_assistant",
            Channel::Api => "api",
            Channel::Guest => "guest_link",
        }
    }

    /// The channel a row's owning device id stands for; `None` for an app.
    pub fn of_device(id: Option<&str>) -> Option<Channel> {
        Channel::ALL
            .into_iter()
            .find(|channel| Some(channel.device_id()) == id)
    }

    /// `started_by` for a row owned by `id`: the channel, or `"app"`.
    pub fn started_by_device(id: Option<&str>) -> &'static str {
        Channel::of_device(id).map_or("app", Channel::started_by)
    }
}

#[cfg(test)]
mod tests {
    use super::Channel;

    #[test]
    fn each_channel_has_its_device_and_label() {
        assert_eq!(Channel::Api.device_id(), "api");
        assert_eq!(Channel::Assistant.device_id(), "ai-assistant");
        assert_eq!(Channel::Api.started_by(), "api");
        assert_eq!(Channel::Assistant.started_by(), "ai_assistant");
        assert_eq!(Channel::of_device(Some("api")), Some(Channel::Api));
        assert_eq!(
            Channel::of_device(Some("ai-assistant")),
            Some(Channel::Assistant)
        );
        assert_eq!(Channel::Guest.device_id(), "guest-link");
        assert_eq!(Channel::of_device(Some("guest-link")), Some(Channel::Guest));
        assert_eq!(Channel::of_device(Some("dev-1")), None);
        assert_eq!(Channel::of_device(None), None);
    }
}
