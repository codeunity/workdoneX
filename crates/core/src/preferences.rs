use crate::{Error, Result, Stores};
use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    #[default]
    En,
    De,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum Scheme {
    #[default]
    System,
    Light,
    Dark,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum DateFormat {
    #[default]
    Medium,
    Short,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
pub enum TimeFormat {
    #[default]
    #[serde(rename = "24")]
    TwentyFourHour,
    #[serde(rename = "12")]
    TwelveHour,
}

/// Closed enums validate the wire and on-disk representations using the same schema.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(deny_unknown_fields)]
pub struct Preferences {
    pub language: Language,
    pub scheme: Scheme,
    pub date: DateFormat,
    pub time: TimeFormat,
}

impl Stores {
    pub fn preferences(&self, system_language: Language) -> Result<Preferences> {
        // Only malformed or missing preferences fall back. Keep actual read failures visible.
        Ok(self
            .setting("preferences")?
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or(Preferences {
                language: system_language,
                ..Preferences::default()
            }))
    }

    pub fn save_preferences(&self, preferences: Preferences) -> Result<()> {
        let value = serde_json::to_string(&preferences).map_err(|_| Error::InvalidInput)?;
        self.set_setting("preferences", &value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn missing_invalid_and_unknown_preferences_use_localized_defaults() -> Result<()> {
        let root = tempfile::tempdir()?;
        let stores = Stores::open(root.path(), root.path())?;
        let defaults = Preferences {
            language: Language::De,
            ..Preferences::default()
        };
        assert_eq!(stores.preferences(Language::De)?, defaults);
        for raw in [
            "not JSON",
            "{}",
            r#"{"language":"en","scheme":"future","date":"medium","time":"24"}"#,
            r#"{"language":"en","scheme":"light","date":"short","time":"12","future":1}"#,
        ] {
            stores.set_setting("preferences", raw)?;
            assert_eq!(stores.preferences(Language::De)?, defaults);
        }
        let preferences = Preferences {
            language: Language::En,
            scheme: Scheme::Dark,
            date: DateFormat::Short,
            time: TimeFormat::TwelveHour,
        };
        stores.save_preferences(preferences)?;
        drop(stores);
        let reopened = Stores::open(root.path(), root.path())?;
        assert_eq!(reopened.preferences(Language::De)?, preferences);
        assert_eq!(
            reopened.setting("preferences")?.as_deref(),
            Some(r#"{"language":"en","scheme":"dark","date":"short","time":"12"}"#)
        );
        Ok(())
    }
}
