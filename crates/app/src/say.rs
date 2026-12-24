//! What an app says, and amounts. The server uses the same.
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum To {
    All,
    One(usize),
}

/// What an app says, and to whom.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Say {
    pub messages: Vec<(To, Value)>,
    pub over: bool,
}

impl Say {
    pub fn nothing() -> Self {
        Say::default()
    }
    pub fn all(msg: Value) -> Self {
        Say::nothing().and_all(msg)
    }
    /// For one player only. At most 4,000 bytes of JSON: then every answer looks the same on its way.
    pub fn to(player: usize, msg: Value) -> Self {
        Say::nothing().and_to(player, msg)
    }
    pub fn and_all(mut self, msg: Value) -> Self {
        self.messages.push((To::All, msg));
        self
    }
    pub fn and_to(mut self, player: usize, msg: Value) -> Self {
        self.messages.push((To::One(player), msg));
        self
    }
    /// The app needs no more messages: `finish` comes next.
    pub fn done(mut self) -> Self {
        self.over = true;
        self
    }
}

/// "7.5" to 75000000 stroops. Whole tokens, up to 7 places.
pub fn amount(v: &Value) -> Result<i128, String> {
    let s = match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => return Err("an amount is text, like \"7.5\"".into()),
    };
    let (whole, frac) = s.split_once('.').unwrap_or((&s, ""));
    let digits = |t: &str| !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit());
    if !digits(whole) || whole.len() > 12 || frac.len() > 7 || (s.contains('.') && !digits(frac)) {
        return Err(format!("{s:.40} is not an amount: whole tokens with up to 7 places, like \"7.5\""));
    }
    Ok(whole.parse::<i128>().unwrap() * 10_000_000 + format!("{frac:0<7}").parse::<i128>().unwrap())
}

/// 75000000 stroops to "7.5".
pub fn text(stroops: i128) -> String {
    let (sign, v) = if stroops < 0 { ("-", -stroops) } else { ("", stroops) };
    let frac = format!("{:07}", v % 10_000_000);
    let frac = frac.trim_end_matches('0');
    format!("{sign}{}{}{frac}", v / 10_000_000, if frac.is_empty() { "" } else { "." })
}
