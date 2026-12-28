// Hermes Browser Dashboard: scheduled AI-generated HTML New Tab page with live theme CSS sync.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{mpsc, Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

#[derive(Clone, Copy, Debug)]
pub struct PaletteTokens {
    pub id: &'static str,
    pub name: &'static str,
    pub is_dark: bool,
    pub bg: &'static str,
    pub side: &'static str,
    pub card: &'static str,
    pub border: &'static str,
    pub border2: &'static str,
    pub text: &'static str,
    pub side_text: &'static str,
    pub muted: &'static str,
    pub hover: &'static str,
    pub active: &'static str,
    pub btn: &'static str,
    pub input_bg: &'static str,
    pub rim: &'static str,
    pub accent: &'static str,
}

pub const PALETTES: &[PaletteTokens] = &[
    PaletteTokens {
        id: "light", name: "Light", is_dark: false,
        bg: "#f0f0f0", side: "#f0f0f0", card: "#f5f5f5", border: "#e0e0e0", border2: "#e6e6e6",
        text: "#111111", side_text: "#222222", muted: "#5f6368", hover: "#e7e7e7", active: "#e4e4e4",
        btn: "#e4e4e4", input_bg: "#ffffff", rim: "#c2c4c8", accent: "#1a73e8",
    },
    PaletteTokens {
        id: "dark", name: "Dark", is_dark: true,
        bg: "#181818", side: "#161616", card: "#1e1e1e", border: "#2e2e2e", border2: "#2a2a2a",
        text: "#f0f0f0", side_text: "#e0e0e0", muted: "#a6a6a6", hover: "#292929", active: "#2c2c2c",
        btn: "#262626", input_bg: "#222222", rim: "#3c3f44", accent: "#8ab4f8",
    },
    PaletteTokens {
        id: "paper", name: "Book paper", is_dark: false,
        bg: "#e9e2d0", side: "#e9e2d0", card: "#f7f1e3", border: "#d8cdb4", border2: "#ded4bd",
        text: "#3b3226", side_text: "#5b5040", muted: "#8a7d68", hover: "#ece3d0", active: "#e5dbc5",
        btn: "#e5dbc5", input_bg: "#fdf9ef", rim: "#bfb49a", accent: "#6b4f2a",
    },
    PaletteTokens {
        id: "rose", name: "Rose", is_dark: false,
        bg: "#f7eef0", side: "#f7eef0", card: "#fbf5f6", border: "#e8d5da", border2: "#eddde1",
        text: "#4a3038", side_text: "#6b4a54", muted: "#987a84", hover: "#f1e2e6", active: "#ebd8dd",
        btn: "#ebd8dd", input_bg: "#fffafa", rim: "#cbb4bb", accent: "#8a3a55",
    },
    PaletteTokens {
        id: "ocean", name: "Ocean", is_dark: false,
        bg: "#e6f0f3", side: "#e6f0f3", card: "#f2f8fa", border: "#d0e0e6", border2: "#d7e5ea",
        text: "#1f3540", side_text: "#42596a", muted: "#6c8797", hover: "#dceaf0", active: "#d5e5ec",
        btn: "#d5e5ec", input_bg: "#fbfeff", rim: "#b3cad3", accent: "#1d5d78",
    },
    PaletteTokens {
        id: "sunset", name: "Sunset", is_dark: false,
        bg: "#faf1e8", side: "#f4e6d8", card: "#fffaf5", border: "#e8d4c2", border2: "#eedccc",
        text: "#3a261e", side_text: "#664538", muted: "#987566", hover: "#f3e2d3", active: "#ebd6c3",
        btn: "#eedac8", input_bg: "#fffdfb", rim: "#d6bca6", accent: "#c45d3a",
    },
    PaletteTokens {
        id: "solarized-light", name: "Solarized Light", is_dark: false,
        bg: "#eee8d5", side: "#e9e2ce", card: "#fdf6e3", border: "#d9d1bc", border2: "#e2dac6",
        text: "#073642", side_text: "#586e75", muted: "#657b83", hover: "#e5dec9", active: "#ddd5be",
        btn: "#e4ddc7", input_bg: "#fffdf5", rim: "#c9c0a8", accent: "#268bd2",
    },
    PaletteTokens {
        id: "solarized-dark", name: "Solarized Dark", is_dark: true,
        bg: "#002b36", side: "#00232c", card: "#073642", border: "#134755", border2: "#0e3e4b",
        text: "#d6e2e4", side_text: "#93a1a1", muted: "#839496", hover: "#0d404e", active: "#134a59",
        btn: "#0c3d4a", input_bg: "#06313c", rim: "#1d5564", accent: "#2aa198",
    },
    PaletteTokens {
        id: "gruvbox-light", name: "Gruvbox Light", is_dark: false,
        bg: "#ebdbb2", side: "#e5d4a8", card: "#fbf1c7", border: "#d5c4a1", border2: "#dfd0ae",
        text: "#282828", side_text: "#504945", muted: "#7c6f64", hover: "#e5d5ad", active: "#d9c89e",
        btn: "#e2d2aa", input_bg: "#fdf6d8", rim: "#c2b18c", accent: "#af3a03",
    },
    PaletteTokens {
        id: "gruvbox-dark", name: "Gruvbox Dark", is_dark: true,
        bg: "#282828", side: "#1d2021", card: "#32302f", border: "#504945", border2: "#3c3836",
        text: "#ebdbb2", side_text: "#d5c4a1", muted: "#a89984", hover: "#3c3836", active: "#47413e",
        btn: "#3c3836", input_bg: "#282828", rim: "#665c54", accent: "#fabd2f",
    },
    PaletteTokens {
        id: "catppuccin-latte", name: "Catppuccin Latte", is_dark: false,
        bg: "#e6e9ef", side: "#dce0e8", card: "#eff1f5", border: "#ccd0da", border2: "#d4d8e2",
        text: "#4c4f69", side_text: "#5c5f77", muted: "#6c6f85", hover: "#dce0e8", active: "#d1d6e0",
        btn: "#dce0e8", input_bg: "#f8f9fc", rim: "#bcc0cc", accent: "#8839ef",
    },
    PaletteTokens {
        id: "catppuccin-mocha", name: "Catppuccin Mocha", is_dark: true,
        bg: "#1e1e2e", side: "#181825", card: "#242437", border: "#313244", border2: "#2a2b3d",
        text: "#cdd6f4", side_text: "#bac2de", muted: "#a6adc8", hover: "#313244", active: "#3b3d52",
        btn: "#313244", input_bg: "#232336", rim: "#45475a", accent: "#cba6f7",
    },
    PaletteTokens {
        id: "midnight", name: "Midnight", is_dark: true,
        bg: "#0f1626", side: "#0c1220", card: "#151e31", border: "#24304a", border2: "#1f2a41",
        text: "#e6ecf7", side_text: "#b3c0d9", muted: "#8493b0", hover: "#1d2940", active: "#22304a",
        btn: "#1c2740", input_bg: "#1a2438", rim: "#32445e", accent: "#7aa2f7",
    },
    PaletteTokens {
        id: "forest", name: "Forest", is_dark: true,
        bg: "#0f1a14", side: "#0c1510", card: "#14211a", border: "#22362a", border2: "#1d2e24",
        text: "#e3efe4", side_text: "#b0c9b5", muted: "#7f9b85", hover: "#1a2c21", active: "#1e3226",
        btn: "#192a20", input_bg: "#18271e", rim: "#2f4a39", accent: "#7bc491",
    },
    PaletteTokens {
        id: "nord", name: "Nord", is_dark: true,
        bg: "#2e3440", side: "#292e39", card: "#333a47", border: "#434c5e", border2: "#3b4252",
        text: "#eceff4", side_text: "#d8dee9", muted: "#9aa5b8", hover: "#3b4252", active: "#434c5e",
        btn: "#3b4252", input_bg: "#2e3440", rim: "#4c566a", accent: "#88c0d0",
    },
    PaletteTokens {
        id: "amethyst", name: "Amethyst", is_dark: true,
        bg: "#191624", side: "#14111d", card: "#211d30", border: "#352f4d", border2: "#2d2742",
        text: "#f0ecf9", side_text: "#c9c0dc", muted: "#948aa8", hover: "#2c2640", active: "#342d4c",
        btn: "#2a243e", input_bg: "#1e1a2c", rim: "#443b61", accent: "#c4a7e7",
    },
    PaletteTokens {
        id: "dracula", name: "Dracula", is_dark: true,
        bg: "#282a36", side: "#21222c", card: "#303342", border: "#44475a", border2: "#3a3d4f",
        text: "#f8f8f2", side_text: "#d6d7e4", muted: "#9ea4c7", hover: "#3b3e50", active: "#44475a",
        btn: "#3b3e50", input_bg: "#282a36", rim: "#565a72", accent: "#bd93f9",
    },
    PaletteTokens {
        id: "tokyo-night", name: "Tokyo Night", is_dark: true,
        bg: "#1a1b26", side: "#16161e", card: "#24283b", border: "#333952", border2: "#2b3047",
        text: "#c0caf5", side_text: "#a9b1d6", muted: "#7882ab", hover: "#292e42", active: "#313750",
        btn: "#292e42", input_bg: "#1f2335", rim: "#414868", accent: "#7aa2f7",
    },
    PaletteTokens {
        id: "one-dark", name: "One Dark", is_dark: true,
        bg: "#282c34", side: "#21252b", card: "#2c313c", border: "#3e4451", border2: "#353b47",
        text: "#dce1ea", side_text: "#abb2bf", muted: "#828997", hover: "#353b47", active: "#3e4451",
        btn: "#333842", input_bg: "#252931", rim: "#4b5263", accent: "#61afef",
    },
    PaletteTokens {
        id: "everforest", name: "Everforest", is_dark: true,
        bg: "#2d353b", side: "#232a2e", card: "#343f44", border: "#475258", border2: "#3d484d",
        text: "#d3c6aa", side_text: "#b8b09c", muted: "#859289", hover: "#3d484d", active: "#475258",
        btn: "#3a454a", input_bg: "#2b3339", rim: "#56635f", accent: "#a7c080",
    },
];

pub fn find_palette(id: &str) -> Option<&'static PaletteTokens> {
    PALETTES.iter().find(|p| p.id == id)
}

#[derive(Clone, Copy, Debug)]
pub struct WallpaperPreset {
    pub id: &'static str,
    pub name_en: &'static str,
    pub name_fa: &'static str,
    pub tone: &'static str,
    pub default_dim: u32,
    pub css: &'static str,
}

pub const WALLPAPERS: &[WallpaperPreset] = &[
    WallpaperPreset {
        id: "damavand-dusk", name_en: "Damavand dusk", name_fa: "غروب دماوند", tone: "dark", default_dim: 16,
        css: r#"url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%201600%20900%22%20preserveAspectRatio%3D%22xMidYMid%20slice%22%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22sky%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%220%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%230f172a%22%2F%3E%3Cstop%20offset%3D%2245%25%22%20stop-color%3D%22%23312e59%22%2F%3E%3Cstop%20offset%3D%2272%25%22%20stop-color%3D%22%239a4b5c%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%23e89a6a%22%2F%3E%3C%2FlinearGradient%3E%3CradialGradient%20id%3D%22glow%22%20cx%3D%2252%25%22%20cy%3D%2262%25%22%20r%3D%2238%25%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%23ffd2a6%22%20stop-opacity%3D%22.55%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%23ffd2a6%22%20stop-opacity%3D%220%22%2F%3E%3C%2FradialGradient%3E%3C%2Fdefs%3E%3Crect%20width%3D%221600%22%20height%3D%22900%22%20fill%3D%22url(%23sky)%22%2F%3E%3Crect%20width%3D%221600%22%20height%3D%22900%22%20fill%3D%22url(%23glow)%22%2F%3E%3Cg%20fill%3D%22%23fff%22%20fill-opacity%3D%22.65%22%3E%3Ccircle%20cx%3D%22210%22%20cy%3D%22140%22%20r%3D%221.4%22%2F%3E%3Ccircle%20cx%3D%22430%22%20cy%3D%2295%22%20r%3D%221.1%22%2F%3E%3Ccircle%20cx%3D%22690%22%20cy%3D%22160%22%20r%3D%221.6%22%2F%3E%3Ccircle%20cx%3D%22980%22%20cy%3D%22110%22%20r%3D%221.3%22%2F%3E%3Ccircle%20cx%3D%221220%22%20cy%3D%22180%22%20r%3D%221.2%22%2F%3E%3Ccircle%20cx%3D%221410%22%20cy%3D%22120%22%20r%3D%221.5%22%2F%3E%3Ccircle%20cx%3D%221120%22%20cy%3D%2270%22%20r%3D%221%22%2F%3E%3C%2Fg%3E%3Cpath%20d%3D%22M0%20640%20L260%20510%20L510%20580%20L800%20320%20L1080%20570%20L1320%20490%20L1600%20620%20V900%20H0Z%22%20fill%3D%22%23231c35%22%20fill-opacity%3D%22.86%22%2F%3E%3Cpath%20d%3D%22M760%20355%20L800%20320%20L842%20358%20L818%20378%20L800%20362%20L782%20380Z%22%20fill%3D%22%23f3e8e2%22%20fill-opacity%3D%22.7%22%2F%3E%3Cpath%20d%3D%22M0%20720%20Q360%20610%20740%20690%20T1600%20660%20V900%20H0Z%22%20fill%3D%22%23171326%22%20fill-opacity%3D%22.92%22%2F%3E%3Cpath%20d%3D%22M0%20790%20Q460%20720%20920%20795%20T1600%20760%20V900%20H0Z%22%20fill%3D%22%230d0b16%22%2F%3E%3C%2Fsvg%3E")"#,
    },
    WallpaperPreset {
        id: "aurora-fjord", name_en: "Polar aurora", name_fa: "شفق قطبی", tone: "dark", default_dim: 14,
        css: r#"url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%201600%20900%22%20preserveAspectRatio%3D%22xMidYMid%20slice%22%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22s%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%220%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%23050b16%22%2F%3E%3Cstop%20offset%3D%2260%25%22%20stop-color%3D%22%230c2233%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%2313384a%22%2F%3E%3C%2FlinearGradient%3E%3ClinearGradient%20id%3D%22a1%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%221%22%20y2%3D%220%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%232dd4bf%22%20stop-opacity%3D%220%22%2F%3E%3Cstop%20offset%3D%2235%25%22%20stop-color%3D%22%232dd4bf%22%20stop-opacity%3D%22.55%22%2F%3E%3Cstop%20offset%3D%2265%25%22%20stop-color%3D%22%2360a5fa%22%20stop-opacity%3D%22.42%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%23a78bfa%22%20stop-opacity%3D%220%22%2F%3E%3C%2FlinearGradient%3E%3ClinearGradient%20id%3D%22a2%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%221%22%20y2%3D%220%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%2334d399%22%20stop-opacity%3D%220%22%2F%3E%3Cstop%20offset%3D%2250%25%22%20stop-color%3D%22%2334d399%22%20stop-opacity%3D%22.4%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%2322d3ee%22%20stop-opacity%3D%220%22%2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Crect%20width%3D%221600%22%20height%3D%22900%22%20fill%3D%22url(%23s)%22%2F%3E%3Cpath%20d%3D%22M-80%20280%20Q380%2080%20840%20240%20T1700%20180%20L1700%20420%20Q1180%20340%20760%20440%20T-80%20460Z%22%20fill%3D%22url(%23a1)%22%2F%3E%3Cpath%20d%3D%22M-40%20360%20Q460%20220%20960%20320%20T1680%20250%20L1680%20490%20Q1120%20430%20700%20500%20T-40%20520Z%22%20fill%3D%22url(%23a2)%22%2F%3E%3Cpath%20d%3D%22M0%20640%20L280%20510%20L540%20600%20L780%20540%20L1060%20630%20L1380%20490%20L1600%20610%20V900%20H0Z%22%20fill%3D%22%2308131d%22%2F%3E%3Cpath%20d%3D%22M0%20730%20L420%20670%20L820%20740%20L1240%20660%20L1600%20720%20V900%20H0Z%22%20fill%3D%22%23040a11%22%2F%3E%3C%2Fsvg%3E")"#,
    },
    WallpaperPreset {
        id: "golden-dunes", name_en: "Golden dunes", name_fa: "تپه‌های طلایی", tone: "light", default_dim: 8,
        css: r#"url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%201600%20900%22%20preserveAspectRatio%3D%22xMidYMid%20slice%22%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22sky%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%220%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%23f7efe3%22%2F%3E%3Cstop%20offset%3D%2255%25%22%20stop-color%3D%22%23f2d6b6%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%23e5b384%22%2F%3E%3C%2FlinearGradient%3E%3ClinearGradient%20id%3D%22d1%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%221%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%23e6b07e%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%23c98657%22%2F%3E%3C%2FlinearGradient%3E%3ClinearGradient%20id%3D%22d2%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%220%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%23d89462%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%23a8643f%22%2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Crect%20width%3D%221600%22%20height%3D%22900%22%20fill%3D%22url(%23sky)%22%2F%3E%3Ccircle%20cx%3D%221140%22%20cy%3D%22280%22%20r%3D%2288%22%20fill%3D%22%23fff4e0%22%20fill-opacity%3D%22.82%22%2F%3E%3Cpath%20d%3D%22M0%20540%20Q320%20420%20690%20520%20T1600%20470%20V900%20H0Z%22%20fill%3D%22%23eab98c%22%20fill-opacity%3D%22.75%22%2F%3E%3Cpath%20d%3D%22M0%20620%20Q460%20490%20920%20610%20T1600%20540%20V900%20H0Z%22%20fill%3D%22url(%23d1)%22%2F%3E%3Cpath%20d%3D%22M0%20730%20Q390%20610%20820%20710%20T1600%20660%20V900%20H0Z%22%20fill%3D%22url(%23d2)%22%2F%3E%3C%2Fsvg%3E")"#,
    },
    WallpaperPreset {
        id: "ocean-horizon", name_en: "Ocean horizon", name_fa: "افق اقیانوس", tone: "dark", default_dim: 14,
        css: r#"url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%201600%20900%22%20preserveAspectRatio%3D%22xMidYMid%20slice%22%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22s%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%220%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%230d2538%22%2F%3E%3Cstop%20offset%3D%2250%25%22%20stop-color%3D%22%231e4e68%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%236fa8b8%22%2F%3E%3C%2FlinearGradient%3E%3ClinearGradient%20id%3D%22w%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%220%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%23163c52%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%23071926%22%2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Crect%20width%3D%221600%22%20height%3D%22540%22%20fill%3D%22url(%23s)%22%2F%3E%3Ccircle%20cx%3D%22800%22%20cy%3D%22510%22%20r%3D%22140%22%20fill%3D%22%23d9f0f5%22%20fill-opacity%3D%22.22%22%2F%3E%3Crect%20y%3D%22540%22%20width%3D%221600%22%20height%3D%22360%22%20fill%3D%22url(%23w)%22%2F%3E%3Cpath%20d%3D%22M0%20570%20Q400%20555%20800%20572%20T1600%20562%22%20fill%3D%22none%22%20stroke%3D%22%238ad2de%22%20stroke-opacity%3D%22.28%22%20stroke-width%3D%222%22%2F%3E%3Cpath%20d%3D%22M0%20620%20Q360%20600%20760%20625%20T1600%20610%22%20fill%3D%22none%22%20stroke%3D%22%238ad2de%22%20stroke-opacity%3D%22.18%22%20stroke-width%3D%222%22%2F%3E%3Cpath%20d%3D%22M0%20690%20Q460%20672%20900%20698%20T1600%20680%22%20fill%3D%22none%22%20stroke%3D%22%238ad2de%22%20stroke-opacity%3D%22.14%22%20stroke-width%3D%222%22%2F%3E%3C%2Fsvg%3E")"#,
    },
    WallpaperPreset {
        id: "azure-girih", name_en: "Azure girih", name_fa: "گره‌چینی لاجوردی", tone: "dark", default_dim: 18,
        css: r#"url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%201600%20900%22%20preserveAspectRatio%3D%22xMidYMid%20slice%22%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22bg%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%221%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%230b1f3a%22%2F%3E%3Cstop%20offset%3D%2255%25%22%20stop-color%3D%22%23123a63%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%230f4c5c%22%2F%3E%3C%2FlinearGradient%3E%3Cpattern%20id%3D%22g%22%20width%3D%22120%22%20height%3D%22120%22%20patternUnits%3D%22userSpaceOnUse%22%3E%3Cpath%20d%3D%22M60%200%20L120%2060%20L60%20120%20L0%2060Z%20M60%2018%20L102%2060%20L60%20102%20L18%2060Z%20M0%200%20L120%20120%20M120%200%20L0%20120%22%20fill%3D%22none%22%20stroke%3D%22%237dd3fc%22%20stroke-opacity%3D%22.14%22%20stroke-width%3D%221.2%22%2F%3E%3Ccircle%20cx%3D%2260%22%20cy%3D%2260%22%20r%3D%2214%22%20fill%3D%22none%22%20stroke%3D%22%23fbbf24%22%20stroke-opacity%3D%22.16%22%20stroke-width%3D%221.2%22%2F%3E%3C%2Fpattern%3E%3C%2Fdefs%3E%3Crect%20width%3D%221600%22%20height%3D%22900%22%20fill%3D%22url(%23bg)%22%2F%3E%3Crect%20width%3D%221600%22%20height%3D%22900%22%20fill%3D%22url(%23g)%22%2F%3E%3CradialGradient%20id%3D%22v%22%20cx%3D%2250%25%22%20cy%3D%2245%25%22%20r%3D%2260%25%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%2338bdf8%22%20stop-opacity%3D%22.18%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%23020617%22%20stop-opacity%3D%22.45%22%2F%3E%3C%2FradialGradient%3E%3Crect%20width%3D%221600%22%20height%3D%22900%22%20fill%3D%22url(%23v)%22%2F%3E%3C%2Fsvg%3E")"#,
    },
    WallpaperPreset {
        id: "morning-mist", name_en: "Morning mist", name_fa: "مه صبحگاهی", tone: "light", default_dim: 6,
        css: r#"url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%201600%20900%22%20preserveAspectRatio%3D%22xMidYMid%20slice%22%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22s%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%220%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%23edf3f6%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%23d5e2e8%22%2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Crect%20width%3D%221600%22%20height%3D%22900%22%20fill%3D%22url(%23s)%22%2F%3E%3Cpath%20d%3D%22M0%20520%20Q300%20410%20640%20480%20T1320%20430%20L1600%20490%20V900%20H0Z%22%20fill%3D%22%23b7cad3%22%20fill-opacity%3D%22.55%22%2F%3E%3Cpath%20d%3D%22M0%20610%20Q420%20510%20860%20580%20T1600%20540%20V900%20H0Z%22%20fill%3D%22%2394aeb9%22%20fill-opacity%3D%22.6%22%2F%3E%3Cpath%20d%3D%22M0%20710%20Q380%20640%20820%20695%20T1600%20660%20V900%20H0Z%22%20fill%3D%22%236f8d9b%22%20fill-opacity%3D%22.68%22%2F%3E%3C%2Fsvg%3E")"#,
    },
    WallpaperPreset {
        id: "deep-cosmos", name_en: "Deep cosmos", name_fa: "کیهان عمیق", tone: "dark", default_dim: 16,
        css: r#"url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%201600%20900%22%20preserveAspectRatio%3D%22xMidYMid%20slice%22%3E%3Cdefs%3E%3CradialGradient%20id%3D%22n1%22%20cx%3D%2228%25%22%20cy%3D%2232%25%22%20r%3D%2242%25%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%234c1d95%22%20stop-opacity%3D%22.55%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%23090915%22%20stop-opacity%3D%220%22%2F%3E%3C%2FradialGradient%3E%3CradialGradient%20id%3D%22n2%22%20cx%3D%2276%25%22%20cy%3D%2268%25%22%20r%3D%2246%25%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%230e7490%22%20stop-opacity%3D%22.42%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%23090915%22%20stop-opacity%3D%220%22%2F%3E%3C%2FradialGradient%3E%3C%2Fdefs%3E%3Crect%20width%3D%221600%22%20height%3D%22900%22%20fill%3D%22%23090915%22%2F%3E%3Crect%20width%3D%221600%22%20height%3D%22900%22%20fill%3D%22url(%23n1)%22%2F%3E%3Crect%20width%3D%221600%22%20height%3D%22900%22%20fill%3D%22url(%23n2)%22%2F%3E%3Cg%20fill%3D%22%23fff%22%3E%3Ccircle%20cx%3D%22140%22%20cy%3D%22180%22%20r%3D%221.4%22%20opacity%3D%22.8%22%2F%3E%3Ccircle%20cx%3D%22310%22%20cy%3D%22420%22%20r%3D%221%22%20opacity%3D%22.5%22%2F%3E%3Ccircle%20cx%3D%22480%22%20cy%3D%22110%22%20r%3D%221.8%22%20opacity%3D%22.9%22%2F%3E%3Ccircle%20cx%3D%22620%22%20cy%3D%22290%22%20r%3D%221.1%22%20opacity%3D%22.6%22%2F%3E%3Ccircle%20cx%3D%22890%22%20cy%3D%22150%22%20r%3D%221.5%22%20opacity%3D%22.75%22%2F%3E%3Ccircle%20cx%3D%221040%22%20cy%3D%22370%22%20r%3D%221.2%22%20opacity%3D%22.65%22%2F%3E%3Ccircle%20cx%3D%221210%22%20cy%3D%22140%22%20r%3D%221.7%22%20opacity%3D%22.85%22%2F%3E%3Ccircle%20cx%3D%221390%22%20cy%3D%22280%22%20r%3D%221.1%22%20opacity%3D%22.55%22%2F%3E%3Ccircle%20cx%3D%221490%22%20cy%3D%22520%22%20r%3D%221.5%22%20opacity%3D%22.7%22%2F%3E%3Ccircle%20cx%3D%22740%22%20cy%3D%22690%22%20r%3D%221.3%22%20opacity%3D%22.6%22%2F%3E%3Ccircle%20cx%3D%22390%22%20cy%3D%22730%22%20r%3D%221.6%22%20opacity%3D%22.75%22%2F%3E%3Ccircle%20cx%3D%221150%22%20cy%3D%22740%22%20r%3D%221.2%22%20opacity%3D%22.5%22%2F%3E%3C%2Fg%3E%3C%2Fsvg%3E")"#,
    },
    WallpaperPreset {
        id: "minimal-arch", name_en: "Minimal arches", name_fa: "طاق‌های مینیمال", tone: "light", default_dim: 4,
        css: r#"url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%201600%20900%22%20preserveAspectRatio%3D%22xMidYMid%20slice%22%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22bg%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%221%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%23f6f3ee%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%23e8e1d7%22%2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Crect%20width%3D%221600%22%20height%3D%22900%22%20fill%3D%22url(%23bg)%22%2F%3E%3Cpath%20d%3D%22M180%20900%20V460%20A210%20210%200%200%201%20600%20460%20V900Z%22%20fill%3D%22%23dfd5c6%22%20fill-opacity%3D%22.75%22%2F%3E%3Cpath%20d%3D%22M1020%20900%20V520%20A240%20240%200%200%201%201500%20520%20V900Z%22%20fill%3D%22%23d5cab9%22%20fill-opacity%3D%22.65%22%2F%3E%3Ccircle%20cx%3D%22800%22%20cy%3D%22220%22%20r%3D%22140%22%20fill%3D%22%23efe9df%22%20fill-opacity%3D%22.9%22%2F%3E%3C%2Fsvg%3E")"#,
    },
    WallpaperPreset {
        id: "indigo-silk", name_en: "Indigo silk", name_fa: "ابریشم نیلی", tone: "dark", default_dim: 12,
        css: "radial-gradient(circle at 18% 22%, #4f46e5 0%, transparent 48%), radial-gradient(circle at 82% 76%, #0ea5e9 0%, transparent 50%), linear-gradient(135deg, #111827 0%, #1e1b4b 52%, #0f172a 100%)",
    },
    WallpaperPreset {
        id: "emerald-glass", name_en: "Emerald glass", name_fa: "شیشهٔ زمردی", tone: "dark", default_dim: 14,
        css: "radial-gradient(circle at 20% 78%, #10b981 0%, transparent 46%), radial-gradient(circle at 80% 18%, #14b8a6 0%, transparent 44%), linear-gradient(135deg, #052e2b 0%, #064e3b 52%, #0b1f1c 100%)",
    },
    WallpaperPreset {
        id: "peach-dusk", name_en: "Peach dusk", name_fa: "غروب هلویی", tone: "light", default_dim: 4,
        css: "radial-gradient(circle at 22% 24%, #fde68a 0%, transparent 45%), radial-gradient(circle at 82% 72%, #fbcfe8 0%, transparent 48%), linear-gradient(135deg, #fff7ed 0%, #ffedd5 50%, #fce7f3 100%)",
    },
    WallpaperPreset {
        id: "nordic-frost", name_en: "Nordic frost", name_fa: "یخ‌زدگی نوردیک", tone: "light", default_dim: 4,
        css: "radial-gradient(circle at 16% 20%, #dbeafe 0%, transparent 48%), radial-gradient(circle at 84% 78%, #e0e7ff 0%, transparent 46%), linear-gradient(135deg, #f8fafc 0%, #eef2f7 52%, #e2e8f0 100%)",
    },
];

pub fn find_wallpaper(id: &str) -> Option<&'static WallpaperPreset> {
    WALLPAPERS.iter().find(|w| w.id == id)
}

#[derive(Clone, Debug)]
pub struct ThemeSnapshot {
    pub palette: &'static PaletteTokens,
    pub is_dark: bool,
    pub accent: String,
    pub accent_fg: String,
    pub has_bg: bool,
    pub bg_tone: &'static str,
    pub wallpaper_id: String,
    pub wallpaper_name: String,
    pub wallpaper_css: String,
    pub wallpaper_path: Option<String>,
    pub blur: u32,
    pub dim: u32,
    pub font_stack: String,
    pub mono_stack: String,
    pub lang: &'static str,
    pub dir: &'static str,
    pub hb_fg: String,
    pub hb_fg_muted: String,
    pub hb_glass: String,
    pub hb_glass_strong: String,
    pub hb_glass_hover: String,
    pub hb_line: String,
    pub hb_shadow: String,
}

fn is_hex6(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit())
}

fn contrast_fg_for_hex(hex: &str) -> &'static str {
    if !is_hex6(hex) {
        return "#ffffff";
    }
    let r = u8::from_str_radix(&hex[1..3], 16).unwrap_or(0) as f64;
    let g = u8::from_str_radix(&hex[3..5], 16).unwrap_or(0) as f64;
    let b = u8::from_str_radix(&hex[5..7], 16).unwrap_or(0) as f64;
    if 0.2126 * r + 0.7152 * g + 0.0722 * b > 145.0 {
        "#141414"
    } else {
        "#ffffff"
    }
}

pub fn resolve_theme_snapshot(cfg: &Value, os_theme: &str, file_token: &str) -> ThemeSnapshot {
    let app_raw = cfg["theme"].as_str().unwrap_or("light");
    let app_eff = if app_raw == "system" {
        if os_theme == "dark" { "dark" } else { "light" }
    } else if find_palette(app_raw).is_some() {
        app_raw
    } else if crate::is_dark_theme(app_raw) {
        "dark"
    } else {
        "light"
    };

    let pv_raw = cfg["pvTheme"].as_str().unwrap_or("auto");
    let eff_id = if pv_raw.is_empty() || pv_raw == "auto" {
        app_eff
    } else if pv_raw == "system" {
        if os_theme == "dark" { "dark" } else { "light" }
    } else if find_palette(pv_raw).is_some() {
        pv_raw
    } else {
        app_eff
    };
    let palette = find_palette(eff_id).unwrap_or(&PALETTES[0]);
    let is_dark = palette.is_dark;

    let pv_accent = cfg["pvAccent"].as_str().unwrap_or("").trim();
    let app_accent = cfg["accent"].as_str().unwrap_or("").trim();
    let accent = if is_hex6(pv_accent) {
        pv_accent.to_string()
    } else if is_hex6(app_accent) {
        app_accent.to_string()
    } else {
        palette.accent.to_string()
    };
    let accent_fg = contrast_fg_for_hex(&accent).to_string();

    let lang: &'static str = if cfg["lang"].as_str() == Some("fa") { "fa" } else { "en" };
    let dir: &'static str = if lang == "fa" { "rtl" } else { "ltr" };

    let preset_id = cfg.get("pvBgPreset")
        .and_then(|v| v.as_str())
        .unwrap_or("damavand-dusk");
    let blur = cfg["pvBgBlur"]
        .as_f64()
        .map(|n| n.round().clamp(0.0, 24.0) as u32)
        .unwrap_or(0);

    let (has_bg, bg_tone, wallpaper_id, wallpaper_name, wallpaper_css, wallpaper_path, default_dim) =
        if preset_id == "custom" {
            let p = cfg["pvBgCustom"].as_str().unwrap_or("").trim();
            if !p.is_empty() {
                let css = if p.starts_with("http://") || p.starts_with("https://") || p.starts_with("data:") {
                    format!("url(\"{}\")", p.replace('\\', "\\\\").replace('"', "\\\""))
                } else {
                    format!("url(\"/f?t={}&p={}\")", file_token, crate::launcher::percent_encode(p))
                };
                (
                    true,
                    "dark",
                    "custom".to_string(),
                    if lang == "fa" { "تصویر دلخواه".to_string() } else { "Custom image".to_string() },
                    css,
                    Some(p.to_string()),
                    16,
                )
            } else {
                (
                    false,
                    if is_dark { "dark" } else { "light" },
                    "none".to_string(),
                    if lang == "fa" { "ساده (بدون تصویر)".to_string() } else { "None".to_string() },
                    "none".to_string(),
                    None,
                    0,
                )
            }
        } else if let Some(preset) = find_wallpaper(preset_id) {
            (
                true,
                preset.tone,
                preset.id.to_string(),
                if lang == "fa" { preset.name_fa.to_string() } else { preset.name_en.to_string() },
                preset.css.to_string(),
                None,
                preset.default_dim,
            )
        } else {
            (
                false,
                if is_dark { "dark" } else { "light" },
                "none".to_string(),
                if lang == "fa" { "ساده (بدون تصویر)".to_string() } else { "None".to_string() },
                "none".to_string(),
                None,
                0,
            )
        };

    let dim = cfg.get("pvBgDim")
        .and_then(|v| v.as_f64())
        .map(|n| n.round().clamp(0.0, 70.0) as u32)
        .unwrap_or(default_dim);

    let (hb_fg, hb_fg_muted, hb_glass, hb_glass_strong, hb_glass_hover, hb_line, hb_shadow) =
        if has_bg && bg_tone == "dark" {
            (
                "#f6f8fc".to_string(),
                "rgba(240, 244, 252, 0.78)".to_string(),
                "rgba(18, 22, 32, 0.52)".to_string(),
                "rgba(22, 27, 40, 0.72)".to_string(),
                "rgba(34, 42, 60, 0.68)".to_string(),
                "rgba(255, 255, 255, 0.16)".to_string(),
                "0 12px 34px rgba(0, 0, 0, 0.28)".to_string(),
            )
        } else if has_bg && bg_tone == "light" {
            (
                "#1b2230".to_string(),
                "rgba(27, 34, 48, 0.72)".to_string(),
                "rgba(255, 255, 255, 0.66)".to_string(),
                "rgba(255, 255, 255, 0.84)".to_string(),
                "rgba(255, 255, 255, 0.92)".to_string(),
                "rgba(27, 34, 48, 0.12)".to_string(),
                "0 10px 28px rgba(20, 30, 50, 0.10)".to_string(),
            )
        } else {
            (
                palette.text.to_string(),
                palette.muted.to_string(),
                format!("color-mix(in srgb, {} 86%, transparent)", palette.card),
                format!("color-mix(in srgb, {} 94%, transparent)", palette.input_bg),
                format!("color-mix(in srgb, {} 92%, transparent)", palette.hover),
                palette.border.to_string(),
                "0 8px 28px rgba(0, 0, 0, 0.08)".to_string(),
            )
        };

    let fa_font = cfg["font"].as_str().unwrap_or("Noto Sans Arabic").replace(['"', '\\'], "");
    let lat_font = cfg["latinFont"].as_str().unwrap_or("Inter").replace(['"', '\\'], "");
    let mono_font = cfg["mono"].as_str().unwrap_or("JetBrains Mono").replace(['"', '\\'], "");
    let font_stack = format!("\"{lat_font}\", \"{fa_font}\", \"Noto Sans Arabic\", \"Inter\", \"Noto Sans\", sans-serif");
    let mono_stack = format!("\"{mono_font}\", \"DejaVu Sans Mono\", ui-monospace, monospace");

    ThemeSnapshot {
        palette,
        is_dark,
        accent,
        accent_fg,
        has_bg,
        bg_tone,
        wallpaper_id,
        wallpaper_name,
        wallpaper_css,
        wallpaper_path,
        blur,
        dim,
        font_stack,
        mono_stack,
        lang,
        dir,
        hb_fg,
        hb_fg_muted,
        hb_glass,
        hb_glass_strong,
        hb_glass_hover,
        hb_line,
        hb_shadow,
    }
}

pub fn render_theme_css(snap: &ThemeSnapshot) -> String {
    let p = snap.palette;
    let scheme = if snap.is_dark { "dark" } else { "light" };
    let scale = if snap.blur > 0 { "1.05" } else { "1" };
    let dim_alpha = format!("{:.2}", snap.dim as f64 / 100.0);
    let (ok, warn, err, info) = if snap.is_dark || (snap.has_bg && snap.bg_tone == "dark") {
        ("#4ade80", "#fbbf24", "#f87171", "#60a5fa")
    } else {
        ("#16a34a", "#d97706", "#dc2626", "#2563eb")
    };

    format!(
        r#":root {{
  color-scheme: {scheme};
  --hb-bg: {bg};
  --hb-surface: {card};
  --hb-card: {card};
  --hb-surface-alt: {side};
  --hb-side: {side};
  --hb-input-bg: {input_bg};
  --hb-hover: {hover};
  --hb-active: {active};
  --hb-btn: {btn};
  --hb-border: {border};
  --hb-border-subtle: {border2};
  --hb-rim: {rim};
  --hb-text: {text};
  --hb-text-secondary: {side_text};
  --hb-muted: {muted};
  --hb-accent: {accent};
  --hb-accent-fg: {accent_fg};
  --hb-accent-soft: color-mix(in srgb, {accent} 18%, transparent);
  --hb-fg: {hb_fg};
  --hb-fg-muted: {hb_fg_muted};
  --hb-glass: {hb_glass};
  --hb-glass-strong: {hb_glass_strong};
  --hb-glass-hover: {hb_glass_hover};
  --hb-line: {hb_line};
  --hb-shadow: {hb_shadow};
  --hb-wallpaper-image: {wp};
  --hb-wallpaper-blur: {blur}px;
  --hb-wallpaper-scale: {scale};
  --hb-wallpaper-dim: {dim_alpha};
  --hb-font: {font};
  --hb-mono: {mono};
  --hb-ok: {ok};
  --hb-warn: {warn};
  --hb-err: {err};
  --hb-info: {info};

  /* Standard browser aliases */
  --bg: var(--hb-bg);
  --side: var(--hb-side);
  --card: var(--hb-card);
  --border: var(--hb-border);
  --border2: var(--hb-border-subtle);
  --text: var(--hb-text);
  --muted: var(--hb-muted);
  --hover: var(--hb-hover);
  --active: var(--hb-active);
  --btn: var(--hb-btn);
  --input-bg: var(--hb-input-bg);
  --rim: var(--hb-rim);
  --accent: var(--hb-accent);
  --nt-fg: var(--hb-fg);
  --nt-muted: var(--hb-fg-muted);
  --nt-glass: var(--hb-glass);
  --nt-glass-strong: var(--hb-glass-strong);
  --nt-glass-hover: var(--hb-glass-hover);
  --nt-line: var(--hb-line);
  --nt-shadow: var(--hb-shadow);
  --font: var(--hb-font);
  --mono: var(--hb-mono);
}}

*, *::before, *::after {{ box-sizing: border-box; }}
html {{ min-height: 100%; background: transparent; }}
body {{
  margin: 0;
  min-height: 100vh;
  font-family: var(--hb-font);
  color: var(--hb-fg);
  background: var(--hb-bg);
  position: relative;
  isolation: isolate;
  overflow-x: hidden;
  padding-bottom: 72px;
  -webkit-font-smoothing: antialiased;
}}
html[data-has-bg="1"] body {{
  background: transparent;
}}
html[data-has-bg="1"] body::before {{
  content: "";
  position: fixed;
  inset: 0;
  z-index: -2;
  pointer-events: none;
  background-image: var(--hb-wallpaper-image);
  background-size: cover;
  background-position: center;
  background-repeat: no-repeat;
  filter: blur(var(--hb-wallpaper-blur));
  transform: scale(var(--hb-wallpaper-scale));
  transition: filter .2s ease, transform .2s ease;
}}
html[data-has-bg="1"] body::after {{
  content: "";
  position: fixed;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background: rgba(10, 12, 18, var(--hb-wallpaper-dim));
  transition: background .2s ease;
}}
a {{ color: var(--hb-accent); }}
code, pre, kbd {{ font-family: var(--hb-mono); }}
::-webkit-scrollbar {{ width: 8px; height: 8px; }}
::-webkit-scrollbar-thumb {{ background: color-mix(in srgb, var(--hb-fg) 22%, transparent); border-radius: 4px; }}
::-webkit-scrollbar-track {{ background: transparent; }}

/* Utility classes dashboards can reuse */
.hb-shell {{ width: 100%; max-width: 1200px; margin: 0 auto; padding: clamp(14px, 2.8vw, 28px); }}
.hb-grid {{ display: grid; gap: 14px; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); }}
.hb-card, .hb-glass {{
  background: var(--hb-glass);
  border: 1px solid var(--hb-line);
  border-radius: 16px;
  padding: 16px;
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  box-shadow: var(--hb-shadow);
  color: var(--hb-fg);
}}
.hb-muted {{ color: var(--hb-fg-muted); }}
.hb-badge {{
  display: inline-flex; align-items: center; gap: 5px;
  padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 600;
  background: var(--hb-accent-soft); color: var(--hb-fg);
  border: 1px solid color-mix(in srgb, var(--hb-accent) 35%, transparent);
}}
.hb-btn {{
  display: inline-flex; align-items: center; gap: 6px;
  padding: 7px 14px; border-radius: 10px; font: inherit; font-size: 13px; font-weight: 500;
  border: 1px solid var(--hb-line); background: var(--hb-glass-strong); color: var(--hb-fg);
  cursor: pointer; text-decoration: none;
  transition: background .14s ease, border-color .14s ease, transform .12s ease;
}}
.hb-btn:hover {{ background: var(--hb-glass-hover); border-color: var(--hb-accent); }}
"#,
        bg = p.bg,
        side = p.side,
        card = p.card,
        border = p.border,
        border2 = p.border2,
        text = p.text,
        side_text = p.side_text,
        muted = p.muted,
        hover = p.hover,
        active = p.active,
        btn = p.btn,
        input_bg = p.input_bg,
        rim = p.rim,
        accent = snap.accent,
        accent_fg = snap.accent_fg,
        hb_fg = snap.hb_fg,
        hb_fg_muted = snap.hb_fg_muted,
        hb_glass = snap.hb_glass,
        hb_glass_strong = snap.hb_glass_strong,
        hb_glass_hover = snap.hb_glass_hover,
        hb_line = snap.hb_line,
        hb_shadow = snap.hb_shadow,
        wp = snap.wallpaper_css,
        blur = snap.blur,
        scale = scale,
        dim_alpha = dim_alpha,
        font = snap.font_stack,
        mono = snap.mono_stack,
        ok = ok,
        warn = warn,
        err = err,
        info = info,
    )
}

fn format_local_now() -> String {
    let mut t: libc::time_t = 0;
    let mut tm: libc::tm = unsafe { std::mem::zeroed() };
    let mut buf = [0u8; 64];
    unsafe {
        libc::time(&mut t);
        if libc::localtime_r(&t, &mut tm).is_null() {
            return format!("{}", now_secs());
        }
        let fmt = b"%Y-%m-%d %H:%M (%A) %Z\0";
        let n = libc::strftime(
            buf.as_mut_ptr() as *mut libc::c_char,
            buf.len(),
            fmt.as_ptr() as *const libc::c_char,
            &tm,
        );
        if n == 0 {
            return format!("{}", now_secs());
        }
        String::from_utf8_lossy(&buf[..n]).into_owned()
    }
}

pub fn format_interval(hours: f64) -> String {
    let h = hours.clamp(0.25, 168.0);
    if (h - h.round()).abs() < 1e-6 {
        let n = h.round() as u64;
        if n == 1 { "Every 1 hour".to_string() } else { format!("Every {n} hours") }
    } else {
        format!("Every {h:.2} hours")
    }
}

pub fn build_augmented_prompt(
    user_prompt: &str,
    snap: &ThemeSnapshot,
    interval_hours: f64,
    staging_path: Option<&Path>,
) -> String {
    let p = snap.palette;
    let now_str = format_local_now();
    let cadence = format_interval(interval_hours);
    let scheme = if snap.is_dark { "dark" } else { "light" };
    let wp_detail = if snap.wallpaper_id == "custom" {
        format!(
            "Custom image (path: `{}`, tone: `{}`, blur: `{}px`, dim: `{}%`)",
            snap.wallpaper_path.as_deref().unwrap_or("(none)"),
            snap.bg_tone,
            snap.blur,
            snap.dim
        )
    } else if snap.has_bg {
        format!(
            "Built-in preset `{}` ({}) — tone: `{}`, blur: `{}px`, dim: `{}%`",
            snap.wallpaper_id, snap.wallpaper_name, snap.bg_tone, snap.blur, snap.dim
        )
    } else {
        format!("None (solid theme surface, tone: `{}`)", snap.bg_tone)
    };
    let delivery = match staging_path {
        Some(path) => format!(
            "Write the complete, self-contained HTML5 document directly to `{}` using your file-write tool (preferred), OR output ONLY the complete HTML inside a single ```html ... ``` fenced code block in your final reply.",
            path.display()
        ),
        None => "Output the complete, self-contained HTML5 document inside a single ```html ... ``` fenced code block.".to_string(),
    };
    let dir_note = if snap.dir == "rtl" {
        "Browser UI language is Persian (`fa`, `dir=\"rtl\"`). Use RTL layout and Persian labels unless the user prompt requests another language."
    } else {
        "Browser UI language is English (`en`, `dir=\"ltr\"`). Match the language of the user prompt."
    };

    format!(
        r#"<!-- Auto-injected by Hermes Browser Dashboard -->
# System Context: Hermes Browser New Tab Dashboard

You are generating the live HTML5 **New Tab Dashboard** for **Hermes Browser**.
Use your available tools (web search, web fetch, MCP tools, terminal, local files, etc.) to gather **real, up-to-date data** requested by the user. Do not invent fake placeholder data when real data can be fetched.

## Display Environment & Schedule
- **Where it renders**: Inside Hermes Browser's New Tab viewport (full-bleed page replacing the default start page).
- **Current local time**: `{now_str}`
- **Refresh schedule**: `{cadence}` (this prompt runs automatically on that interval; include a subtle last-updated timestamp in the UI).
- **Language & direction**: {dir_note}
- **Responsive requirement**: Must render cleanly from a narrow docked side pane (`360px` wide) up to a full desktop monitor (`1920px+`). Use fluid CSS Grid (`repeat(auto-fit, minmax(260px, 1fr))`), Flexbox, `max-width: 100%`, and zero horizontal overflow (`overflow-x: hidden`).
- **Bottom safe area**: Keep at least `72px` of bottom padding so content is never covered by Hermes Browser's floating bottom-end controls.
- **Navigation**: Normal `<a href="https://...">` links are automatically intercepted and opened in Hermes Browser tabs.

## Active Browser Theme & Wallpaper
- **Theme / Palette**: `{}` (`{}`) — color scheme: `{scheme}`
- **Accent color**: `{}` (contrast foreground: `{}`)
- **Wallpaper**: {wp_detail}
- **UI font stack**: `{}`
- **Monospace font stack**: `{}`

### Current Resolved Palette Tokens (snapshot at generation time)
| Variable | Current Value | Role |
|---|---|---|
| `--hb-bg` | `{}` | Theme backdrop |
| `--hb-surface` / `--hb-card` | `{}` | Solid card surface |
| `--hb-text` | `{}` | Primary solid-surface text |
| `--hb-muted` | `{}` | Secondary muted text |
| `--hb-border` | `{}` | Standard border |
| `--hb-accent` | `{}` | Primary accent |
| `--hb-fg` | `{}` | Adaptive text over wallpaper or theme |
| `--hb-fg-muted` | `{}` | Adaptive muted text over wallpaper or theme |
| `--hb-glass` | `{}` | Adaptive frosted glass card fill |
| `--hb-glass-strong` | `{}` | Adaptive elevated glass fill |
| `--hb-line` | `{}` | Adaptive hairline border |

## Mandatory Live Theme CSS Contract
Hermes Browser automatically injects `/dashboard/theme.css` into your HTML and updates all CSS custom properties **live** via `postMessage` whenever the user switches themes, accent colors, or wallpapers — **without regenerating your HTML**.

Follow these rules strictly so the dashboard always matches the browser theme:
1. **Use CSS custom properties everywhere** for colors, borders, backgrounds, shadows, and fonts: `var(--hb-fg)`, `var(--hb-fg-muted)`, `var(--hb-glass)`, `var(--hb-glass-strong)`, `var(--hb-glass-hover)`, `var(--hb-surface)`, `var(--hb-line)`, `var(--hb-border)`, `var(--hb-accent)`, `var(--hb-accent-fg)`, `var(--hb-accent-soft)`, `var(--hb-shadow)`, `var(--hb-font)`, `var(--hb-mono)`, `var(--hb-ok)`, `var(--hb-warn)`, `var(--hb-err)`, `var(--hb-info)`.
2. **Do NOT hardcode** opaque `background` colors on `html` or `body` — keep `background: transparent;` on `body` so Hermes Browser's live theme & wallpaper backdrop shows through automatically.
3. **Do NOT hardcode** fixed dark/light text colors (`#fff`, `#000`, `#111`, etc.) or solid light/dark card backgrounds. Use `var(--hb-glass)` with `backdrop-filter: blur(14px);` and `border: 1px solid var(--hb-line);` for cards so they look great on both light and dark themes and over any wallpaper.
4. Keep the HTML self-contained (inline `<style>` and minimal vanilla `<script>` if helpful). Do not depend on external CDNs for core layout or CSS.

## Output Delivery
{delivery}
Include no placeholders or TODOs. Make the visual design crisp, balanced, scannable, and pleasant to open on every new tab.

---

## User Dashboard Prompt
{user_prompt}
"#,
        p.id,
        p.name,
        snap.accent,
        snap.accent_fg,
        snap.font_stack,
        snap.mono_stack,
        p.bg,
        p.card,
        p.text,
        p.muted,
        p.border,
        snap.accent,
        snap.hb_fg,
        snap.hb_fg_muted,
        snap.hb_glass,
        snap.hb_glass_strong,
        snap.hb_line,
    )
}

pub fn extract_html_from_output(raw: &str) -> Option<String> {
    let text = raw.trim();
    if text.is_empty() {
        return None;
    }

    // 1. Scan fenced code blocks (prefer complete HTML doc, else largest HTML-ish block).
    let mut best_doc: Option<String> = None;
    let mut best_frag: Option<String> = None;
    let mut rest = text;
    while let Some(open_idx) = rest.find("```") {
        let after_open = &rest[open_idx + 3..];
        let nl = match after_open.find('\n') {
            Some(i) => i,
            None => break,
        };
        let lang = after_open[..nl].trim().to_ascii_lowercase();
        let body_start = &after_open[nl + 1..];
        let close_idx = match body_start.find("```") {
            Some(i) => i,
            None => break,
        };
        let candidate = body_start[..close_idx].trim();
        let low = candidate.to_ascii_lowercase();
        let is_doc = low.contains("<!doctype html") || low.contains("<html");
        let is_html_lang = lang.is_empty() || lang == "html" || lang == "htm";
        let has_tags = ["<div", "<main", "<section", "<article", "<header", "<style", "<body"]
            .iter()
            .any(|tag| low.contains(tag));
        if is_doc && (is_html_lang || low.contains("</html>")) {
            best_doc = Some(candidate.to_string());
        } else if (is_html_lang || has_tags) && has_tags {
            if best_frag.as_ref().map(|s| candidate.len() > s.len()).unwrap_or(true) {
                best_frag = Some(candidate.to_string());
            }
        }
        rest = &body_start[close_idx + 3..];
    }
    if let Some(doc) = best_doc {
        return Some(doc);
    }
    if let Some(frag) = best_frag {
        return Some(wrap_html_fragment(&frag));
    }

    // 2. Unfenced full HTML document.
    let low = text.to_ascii_lowercase();
    if let Some(start) = low.find("<!doctype html").or_else(|| low.find("<html")) {
        let slice = &text[start..];
        let slice_low = slice.to_ascii_lowercase();
        if let Some(end_rel) = slice_low.rfind("</html>") {
            return Some(slice[..end_rel + 7].trim().to_string());
        }
        if slice_low.contains("<body") {
            return Some(slice.trim().to_string());
        }
    }

    // 3. Unfenced HTML fragment.
    let starts_tag = text.starts_with('<')
        && ["<div", "<main", "<section", "<article", "<header", "<style", "<body"]
            .iter()
            .any(|t| low.contains(t));
    if starts_tag {
        return Some(wrap_html_fragment(text));
    }

    None
}

fn wrap_html_fragment(frag: &str) -> String {
    let low = frag.to_ascii_lowercase();
    if low.contains("<!doctype") || low.contains("<html") {
        return frag.to_string();
    }
    format!(
        "<!DOCTYPE html>\n<html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"></head><body>\n{frag}\n</body></html>"
    )
}

fn set_or_insert_attr(tag: &str, name: &str, value: &str) -> String {
    let low = tag.to_ascii_lowercase();
    let needle = format!("{name}=");
    if let Some(pos) = low.find(&needle) {
        let prev_ok = pos == 0
            || tag.as_bytes()[pos - 1].is_ascii_whitespace()
            || tag.as_bytes()[pos - 1] == b'<';
        if prev_ok {
            let after_eq = pos + needle.len();
            let bytes = tag.as_bytes();
            let val_end = if after_eq < bytes.len() && (bytes[after_eq] == b'"' || bytes[after_eq] == b'\'') {
                let q = bytes[after_eq];
                let mut i = after_eq + 1;
                while i < bytes.len() && bytes[i] != q {
                    i += 1;
                }
                if i < bytes.len() { i + 1 } else { i }
            } else {
                let mut i = after_eq;
                while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' {
                    i += 1;
                }
                i
            };
            return format!("{}{name}=\"{value}\"{}", &tag[..pos], &tag[val_end..]);
        }
    }
    if let Some(close) = tag.rfind('>') {
        format!("{} {name}=\"{value}\"{}", &tag[..close], &tag[close..])
    } else {
        tag.to_string()
    }
}

fn remove_prior_tag(html: &str, tag_start_needle: &str, close_needle: &str) -> String {
    let mut out = html.to_string();
    loop {
        let low = out.to_ascii_lowercase();
        let Some(pos) = low.find(tag_start_needle) else { break };
        let Some(end_rel) = low[pos..].find(close_needle) else { break };
        out.replace_range(pos..pos + end_rel + close_needle.len(), "");
    }
    out
}

pub fn prepare_served_html(raw_html: &str, snap: &ThemeSnapshot, token: &str, theme_ver: u64) -> String {
    let mut html = wrap_html_fragment(raw_html.trim());
    // Strip any previously injected theme link or bridge script so we never duplicate.
    html = remove_prior_tag(&html, "<link id=\"hb-theme-css\"", ">");
    html = remove_prior_tag(&html, "<script id=\"hb-bridge\"", "</script>");

    let theme_mode = if snap.is_dark { "dark" } else { "light" };
    let has_bg = if snap.has_bg { "1" } else { "0" };

    // Update or insert attributes on <html ...>.
    let low = html.to_ascii_lowercase();
    if let Some(hpos) = low.find("<html") {
        if let Some(hend_rel) = html[hpos..].find('>') {
            let hend = hpos + hend_rel + 1;
            let mut tag = html[hpos..hend].to_string();
            tag = set_or_insert_attr(&tag, "data-theme", theme_mode);
            tag = set_or_insert_attr(&tag, "data-palette", snap.palette.id);
            tag = set_or_insert_attr(&tag, "data-has-bg", has_bg);
            tag = set_or_insert_attr(&tag, "data-bg-tone", snap.bg_tone);
            tag = set_or_insert_attr(&tag, "lang", snap.lang);
            tag = set_or_insert_attr(&tag, "dir", snap.dir);
            html.replace_range(hpos..hend, &tag);
        }
    }

    let css_link = format!(
        "\n<link id=\"hb-theme-css\" rel=\"stylesheet\" href=\"/dashboard/theme.css?t={token}&v={theme_ver}\">\n"
    );
    let low2 = html.to_ascii_lowercase();
    if let Some(hpos) = low2.find("<head") {
        if let Some(hend_rel) = html[hpos..].find('>') {
            let ins = hpos + hend_rel + 1;
            html.insert_str(ins, &css_link);
        }
    } else if let Some(hpos) = low2.find("<html") {
        if let Some(hend_rel) = html[hpos..].find('>') {
            let ins = hpos + hend_rel + 1;
            html.insert_str(
                ins,
                &format!("<head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">{css_link}</head>"),
            );
        }
    } else {
        html.insert_str(0, &css_link);
    }

    let bridge_js = r#"<script id="hb-bridge">(function(){
  if (window.__hbBridgeInit) return;
  window.__hbBridgeInit = true;
  function applyTheme(payload) {
    if (!payload) return;
    var root = document.documentElement;
    if (payload.attrs) {
      Object.keys(payload.attrs).forEach(function(k) {
        var v = payload.attrs[k];
        if (v === null || v === undefined || v === '') root.removeAttribute(k);
        else root.setAttribute(k, String(v));
      });
    }
    if (payload.vars) {
      Object.keys(payload.vars).forEach(function(k) {
        var v = payload.vars[k];
        if (v === null || v === undefined || v === '') root.style.removeProperty(k);
        else root.style.setProperty(k, String(v));
      });
    }
  }
  window.addEventListener('message', function(e) {
    var d = e && e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'hermes-dash-theme') applyTheme(d);
  });
  function handleNav(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var a = t.closest('a[href]');
    if (!a) return;
    var raw = (a.getAttribute('href') || '').trim();
    if (!raw || raw.charAt(0) === '#' || /^javascript:/i.test(raw)) return;
    var href = a.href || raw;
    if (!/^(https?|hermes):/i.test(href)) return;
    if (e.type === 'auxclick' && e.button !== 1) return;
    e.preventDefault();
    var newTab = !!(e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1 || a.target === '_blank');
    try { window.parent.postMessage({ type: 'hermes-dash-nav', url: href, newTab: newTab }, '*'); } catch (_) {}
  }
  document.addEventListener('click', handleNav, true);
  document.addEventListener('auxclick', handleNav, true);
  window.HermesDashboard = {
    navigate: function(url, newTab) {
      try { window.parent.postMessage({ type: 'hermes-dash-nav', url: String(url || ''), newTab: !!newTab }, '*'); } catch (_) {}
    },
    refresh: function() {
      try { window.parent.postMessage({ type: 'hermes-dash-refresh' }, '*'); } catch (_) {}
    },
    openSettings: function() {
      try { window.parent.postMessage({ type: 'hermes-dash-settings' }, '*'); } catch (_) {}
    },
    getTheme: function() {
      var r = document.documentElement;
      return {
        theme: r.getAttribute('data-theme') || '',
        palette: r.getAttribute('data-palette') || '',
        hasBg: r.getAttribute('data-has-bg') === '1',
        bgTone: r.getAttribute('data-bg-tone') || '',
        dir: r.getAttribute('dir') || 'ltr'
      };
    }
  };
  try { window.parent.postMessage({ type: 'hermes-dash-ready' }, '*'); } catch (_) {}
})();</script>"#;

    let low3 = html.to_ascii_lowercase();
    if let Some(bpos) = low3.rfind("</body>") {
        html.insert_str(bpos, &format!("\n{bridge_js}\n"));
    } else if let Some(hpos) = low3.rfind("</html>") {
        html.insert_str(hpos, &format!("\n{bridge_js}\n"));
    } else {
        html.push_str("\n");
        html.push_str(bridge_js);
    }
    html
}

// ---------- Storage & Scheduler ----------

pub fn dashboard_dir() -> PathBuf {
    crate::home().join(".local/share/hermes-lite/dashboard")
}

pub fn dashboard_html_path() -> PathBuf {
    dashboard_dir().join("index.html")
}

fn dashboard_state_path() -> PathBuf {
    dashboard_dir().join("state.json")
}

fn dashboard_prompt_path() -> PathBuf {
    dashboard_dir().join("last_prompt.md")
}

pub fn read_saved_html() -> Option<String> {
    let p = dashboard_html_path();
    let s = std::fs::read_to_string(p).ok()?;
    if s.trim().is_empty() { None } else { Some(s) }
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[derive(Clone, Debug, Default)]
struct DashboardPersist {
    last_generated_at: u64,
    last_attempt_at: u64,
    last_duration_ms: u64,
    last_error: String,
    generation_count: u64,
    version: u64,
}

impl DashboardPersist {
    fn load() -> Self {
        let Ok(text) = std::fs::read_to_string(dashboard_state_path()) else {
            return Self::default();
        };
        let Ok(v) = serde_json::from_str::<Value>(&text) else {
            return Self::default();
        };
        Self {
            last_generated_at: v["lastGeneratedAt"].as_u64().unwrap_or(0),
            last_attempt_at: v["lastAttemptAt"].as_u64().unwrap_or(0),
            last_duration_ms: v["lastDurationMs"].as_u64().unwrap_or(0),
            last_error: v["lastError"].as_str().unwrap_or("").to_string(),
            generation_count: v["generationCount"].as_u64().unwrap_or(0),
            version: v["version"].as_u64().unwrap_or(0),
        }
    }

    fn save(&self) {
        let dir = dashboard_dir();
        let _ = std::fs::create_dir_all(&dir);
        let v = json!({
            "lastGeneratedAt": self.last_generated_at,
            "lastAttemptAt": self.last_attempt_at,
            "lastDurationMs": self.last_duration_ms,
            "lastError": self.last_error,
            "generationCount": self.generation_count,
            "version": self.version,
        });
        let tmp = dir.join("state.json.tmp");
        if let Ok(text) = serde_json::to_string_pretty(&v) {
            if std::fs::write(&tmp, text).is_ok() {
                let _ = std::fs::rename(&tmp, dashboard_state_path());
            }
        }
    }
}

struct DashRuntime {
    persist: DashboardPersist,
    running: bool,
    started_at: u64,
    child_pid: Option<u32>,
    cancel_requested: bool,
    manual_trigger: bool,
    theme_ver: u64,
}

pub struct DashboardManager {
    state: Mutex<DashRuntime>,
    cv: Condvar,
}

static MANAGER: OnceLock<Arc<DashboardManager>> = OnceLock::new();

fn manager() -> Arc<DashboardManager> {
    MANAGER
        .get_or_init(|| {
            Arc::new(DashboardManager {
                state: Mutex::new(DashRuntime {
                    persist: DashboardPersist::load(),
                    running: false,
                    started_at: 0,
                    child_pid: None,
                    cancel_requested: false,
                    manual_trigger: false,
                    theme_ver: 1,
                }),
                cv: Condvar::new(),
            })
        })
        .clone()
}

pub fn interval_hours_from_cfg(cfg: &Value) -> f64 {
    cfg["pvDashIntervalHours"]
        .as_f64()
        .unwrap_or(6.0)
        .clamp(0.25, 168.0)
}

pub fn should_auto_run(
    enabled: bool,
    prompt_nonempty: bool,
    interval_hours: f64,
    last_generated_at: u64,
    last_attempt_at: u64,
    now: u64,
) -> bool {
    if !enabled || !prompt_nonempty {
        return false;
    }
    let interval_secs = (interval_hours.clamp(0.25, 168.0) * 3600.0).round() as u64;
    let due = last_generated_at == 0 || now.saturating_sub(last_generated_at) >= interval_secs;
    if !due {
        return false;
    }
    // Backoff after a failed attempt so we don't hammer Hermes every 30s.
    if last_attempt_at > last_generated_at {
        let backoff = interval_secs.min(900);
        if now.saturating_sub(last_attempt_at) < backoff {
            return false;
        }
    }
    true
}

pub fn theme_version() -> u64 {
    manager().state.lock().unwrap_or_else(|e| e.into_inner()).theme_ver
}

pub fn bump_theme_version() {
    let m = manager();
    let mut g = m.state.lock().unwrap_or_else(|e| e.into_inner());
    g.theme_ver = g.theme_ver.wrapping_add(1).max(1);
}

pub fn notify_config_changed() {
    let m = manager();
    {
        let mut g = m.state.lock().unwrap_or_else(|e| e.into_inner());
        g.theme_ver = g.theme_ver.wrapping_add(1).max(1);
    }
    m.cv.notify_all();
}

pub fn trigger_now() {
    let m = manager();
    {
        let mut g = m.state.lock().unwrap_or_else(|e| e.into_inner());
        g.manual_trigger = true;
    }
    m.cv.notify_all();
}

pub fn cancel_running() {
    let pid = {
        let m = manager();
        let mut g = m.state.lock().unwrap_or_else(|e| e.into_inner());
        if !g.running {
            return;
        }
        g.cancel_requested = true;
        g.child_pid
    };
    if let Some(pid) = pid {
        let _ = Command::new("kill")
            .args(["-TERM", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

pub fn status_json(cfg: &Value, file_srv: &(u16, String)) -> Value {
    let enabled = cfg["pvDashEnabled"].as_bool().unwrap_or(false);
    let prompt = cfg["pvDashPrompt"].as_str().unwrap_or("");
    let interval_hours = interval_hours_from_cfg(cfg);
    let interval_secs = (interval_hours * 3600.0).round() as u64;
    let has_html = dashboard_html_path().is_file();
    let (running, started_at, persist, theme_ver) = {
        let m = manager();
        let g = m.state.lock().unwrap_or_else(|e| e.into_inner());
        (g.running, g.started_at, g.persist.clone(), g.theme_ver)
    };
    let next_refresh_at = if enabled && !prompt.trim().is_empty() {
        if persist.last_generated_at > 0 {
            persist.last_generated_at.saturating_add(interval_secs)
        } else {
            now_secs()
        }
    } else {
        0
    };
    let url = if has_html {
        format!(
            "http://127.0.0.1:{}/dashboard?t={}&v={}",
            file_srv.0, file_srv.1, persist.version
        )
    } else {
        String::new()
    };
    json!({
        "enabled": enabled,
        "hasPrompt": !prompt.trim().is_empty(),
        "intervalHours": interval_hours,
        "hasHtml": has_html,
        "url": url,
        "running": running,
        "startedAt": started_at,
        "lastGeneratedAt": persist.last_generated_at,
        "lastAttemptAt": persist.last_attempt_at,
        "nextRefreshAt": next_refresh_at,
        "lastDurationMs": persist.last_duration_ms,
        "lastError": persist.last_error,
        "generationCount": persist.generation_count,
        "version": persist.version,
        "themeVersion": theme_ver,
    })
}

pub fn preview_prompt(
    cfg: &Value,
    os_theme: &str,
    file_token: &str,
    prompt_override: Option<&str>,
    interval_override: Option<f64>,
) -> String {
    let snap = resolve_theme_snapshot(cfg, os_theme, file_token);
    let prompt = prompt_override.unwrap_or_else(|| cfg["pvDashPrompt"].as_str().unwrap_or(""));
    let interval = interval_override
        .unwrap_or_else(|| interval_hours_from_cfg(cfg))
        .clamp(0.25, 168.0);
    build_augmented_prompt(prompt, &snap, interval, None)
}

fn broadcast_state(js_tx: &mpsc::Sender<String>, load_cfg: fn() -> Value, get_file_srv: fn() -> &'static (u16, String)) {
    let cfg = load_cfg();
    let srv = get_file_srv();
    let payload = status_json(&cfg, srv);
    let _ = js_tx.send(format!(
        "window.__pvDashboardState && window.__pvDashboardState({payload})"
    ));
}

pub fn start_scheduler(
    js_tx: mpsc::Sender<String>,
    load_cfg: fn() -> Value,
    get_os_theme: fn() -> &'static str,
    get_file_srv: fn() -> &'static (u16, String),
) {
    static STARTED: OnceLock<()> = OnceLock::new();
    if STARTED.set(()).is_err() {
        return;
    }
    let m = manager();
    std::thread::spawn(move || {
        // Delay first check slightly so startup stays snappy.
        std::thread::sleep(Duration::from_secs(3));
        loop {
            let cfg = load_cfg();
            let enabled = cfg["pvDashEnabled"].as_bool().unwrap_or(false);
            let prompt = cfg["pvDashPrompt"].as_str().unwrap_or("").to_string();
            let interval_hours = interval_hours_from_cfg(&cfg);
            let now = now_secs();

            let do_run = {
                let mut g = m.state.lock().unwrap_or_else(|e| e.into_inner());
                let manual = g.manual_trigger;
                if manual && !prompt.trim().is_empty() {
                    g.manual_trigger = false;
                    true
                } else if manual {
                    g.manual_trigger = false;
                    false
                } else {
                    should_auto_run(
                        enabled,
                        !prompt.trim().is_empty(),
                        interval_hours,
                        g.persist.last_generated_at,
                        g.persist.last_attempt_at,
                        now,
                    )
                }
            };

            if !do_run {
                let g = m.state.lock().unwrap_or_else(|e| e.into_inner());
                let _ = m.cv.wait_timeout(g, Duration::from_secs(30));
                continue;
            }

            let started_at = now_secs();
            let t0 = Instant::now();
            {
                let mut g = m.state.lock().unwrap_or_else(|e| e.into_inner());
                g.running = true;
                g.started_at = started_at;
                g.cancel_requested = false;
                g.child_pid = None;
            }
            broadcast_state(&js_tx, load_cfg, get_file_srv);

            let dir = dashboard_dir();
            let _ = std::fs::create_dir_all(&dir);
            let staging = dir.join(format!(".staging-{started_at}.html"));
            let prompt_path = dashboard_prompt_path();
            let srv = get_file_srv();
            let snap = resolve_theme_snapshot(&cfg, get_os_theme(), &srv.1);
            let full_prompt = build_augmented_prompt(&prompt, &snap, interval_hours, Some(&staging));
            let _ = std::fs::write(&prompt_path, &full_prompt);

            let result: Result<String, String> = (|| {
                let child = Command::new("hermes")
                    .args([
                        "chat",
                        "--query-file",
                        &prompt_path.to_string_lossy(),
                        "--oneshot",
                        "-Q",
                        "--accept-hooks",
                        "--yolo",
                        "--run-budget",
                        "300",
                        "--source",
                        "oneshot",
                    ])
                    .stdin(Stdio::null())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped())
                    .spawn()
                    .map_err(|e| format!("Could not launch hermes: {e}"))?;

                let pid = child.id();
                {
                    let mut g = m.state.lock().unwrap_or_else(|e| e.into_inner());
                    g.child_pid = Some(pid);
                }

                let output = child
                    .wait_with_output()
                    .map_err(|e| format!("Hermes run failed: {e}"))?;

                let cancelled = {
                    let g = m.state.lock().unwrap_or_else(|e| e.into_inner());
                    g.cancel_requested
                };
                if cancelled {
                    return Err("__CANCELLED__".to_string());
                }

                if let Ok(staged) = std::fs::read_to_string(&staging) {
                    if let Some(html) = extract_html_from_output(&staged) {
                        return Ok(html);
                    }
                }

                let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
                if let Some(html) = extract_html_from_output(&stdout) {
                    return Ok(html);
                }

                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
                let snippet: String = if !stderr.is_empty() {
                    stderr.chars().take(280).collect()
                } else if !stdout.trim().is_empty() {
                    stdout.trim().chars().take(280).collect()
                } else {
                    format!("Hermes exited with status {}", output.status)
                };
                Err(format!("No HTML dashboard produced: {snippet}"))
            })();

            let _ = std::fs::remove_file(&staging);
            let dur_ms = t0.elapsed().as_millis() as u64;
            let finished_at = now_secs();

            {
                let mut g = m.state.lock().unwrap_or_else(|e| e.into_inner());
                g.running = false;
                g.child_pid = None;
                let was_cancelled = g.cancel_requested;
                g.cancel_requested = false;
                if was_cancelled || matches!(result.as_ref(), Err(e) if e == "__CANCELLED__") {
                    // Leave last good HTML and error untouched on user cancel.
                    g.persist.last_error.clear();
                    g.persist.save();
                } else {
                    g.persist.last_attempt_at = finished_at;
                    g.persist.last_duration_ms = dur_ms;
                    match result {
                        Ok(html) => {
                            let tmp = dir.join("index.html.tmp");
                            if std::fs::write(&tmp, &html).is_ok()
                                && std::fs::rename(&tmp, dashboard_html_path()).is_ok()
                            {
                                g.persist.last_generated_at = finished_at;
                                g.persist.last_error.clear();
                                g.persist.generation_count = g.persist.generation_count.saturating_add(1);
                                g.persist.version = g.persist.version.saturating_add(1);
                            } else {
                                g.persist.last_error = "Failed to save dashboard HTML".to_string();
                            }
                        }
                        Err(e) => {
                            g.persist.last_error = e;
                        }
                    }
                    g.persist.save();
                }
            }
            broadcast_state(&js_tx, load_cfg, get_file_srv);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_html_handles_fenced_bare_fragment_and_rejects_prose() {
        let fenced = "Here you go:\n```html\n<!DOCTYPE html><html><head></head><body><h1>Hi</h1></body></html>\n```";
        assert!(extract_html_from_output(fenced).unwrap().starts_with("<!DOCTYPE html>"));

        let bare = "Preface\n<html><body><div>Dash</div></body></html>\nTrailing note";
        assert_eq!(
            extract_html_from_output(bare).unwrap(),
            "<html><body><div>Dash</div></body></html>"
        );

        let frag = "<section class=\"hb-card\"><h2>News</h2></section>";
        let wrapped = extract_html_from_output(frag).unwrap();
        assert!(wrapped.starts_with("<!DOCTYPE html>"));
        assert!(wrapped.contains("<h2>News</h2>"));

        assert!(extract_html_from_output("").is_none());
        assert!(extract_html_from_output("Error: API rate limit exceeded").is_none());
    }

    #[test]
    fn theme_snapshot_and_css_cover_palettes_accents_and_wallpapers() {
        let cfg = json!({ "theme": "dracula", "pvTheme": "auto", "pvBgPreset": "none", "pvAccent": "#eab308", "lang": "fa" });
        let snap = resolve_theme_snapshot(&cfg, "light", "tok123");
        assert_eq!(snap.palette.id, "dracula");
        assert!(snap.is_dark);
        assert_eq!(snap.accent, "#eab308");
        assert_eq!(snap.accent_fg, "#141414");
        assert!(!snap.has_bg);
        assert_eq!(snap.lang, "fa");
        assert_eq!(snap.dir, "rtl");

        let css = render_theme_css(&snap);
        assert!(css.contains("--hb-bg: #282a36;"));
        assert!(css.contains("--hb-accent: #eab308;"));
        assert!(css.contains("--hb-glass:"));
        assert!(css.contains("--nt-fg: var(--hb-fg);"));

        let cfg_wp = json!({ "theme": "light", "pvTheme": "paper", "pvBgPreset": "golden-dunes", "pvBgBlur": 12, "pvBgDim": 20 });
        let snap_wp = resolve_theme_snapshot(&cfg_wp, "dark", "tok123");
        assert_eq!(snap_wp.palette.id, "paper");
        assert!(!snap_wp.is_dark);
        assert!(snap_wp.has_bg);
        assert_eq!(snap_wp.bg_tone, "light");
        assert_eq!(snap_wp.blur, 12);
        assert_eq!(snap_wp.dim, 20);
        assert!(render_theme_css(&snap_wp).contains("--hb-wallpaper-blur: 12px;"));

        let cfg_custom = json!({ "pvTheme": "nord", "pvBgPreset": "custom", "pvBgCustom": "/tmp/my bg.png" });
        let snap_custom = resolve_theme_snapshot(&cfg_custom, "light", "abc");
        assert!(snap_custom.has_bg);
        assert_eq!(snap_custom.wallpaper_id, "custom");
        assert!(snap_custom.wallpaper_css.contains("/f?t=abc&p="));

        for p in PALETTES {
            let s = resolve_theme_snapshot(&json!({ "pvTheme": p.id }), "light", "t");
            assert_eq!(s.palette.id, p.id);
        }
    }

    #[test]
    fn augmented_prompt_includes_theme_wallpaper_responsive_and_user_prompt() {
        let cfg = json!({ "theme": "tokyo-night", "pvBgPreset": "aurora-fjord", "pvBgBlur": 6, "pvBgDim": 18, "lang": "en" });
        let snap = resolve_theme_snapshot(&cfg, "light", "tok");
        let staging = PathBuf::from("/tmp/dash-staging.html");
        let p = build_augmented_prompt("Show top HN stories and Tehran weather", &snap, 3.0, Some(&staging));
        assert!(p.contains("tokyo-night"));
        assert!(p.contains("aurora-fjord"));
        assert!(p.contains("Every 3 hours"));
        assert!(p.contains("360px"));
        assert!(p.contains("--hb-glass"));
        assert!(p.contains("background: transparent"));
        assert!(p.contains("/tmp/dash-staging.html"));
        assert!(p.contains("Show top HN stories and Tehran weather"));
    }

    #[test]
    fn prepare_served_html_injects_attrs_theme_css_and_bridge() {
        let cfg = json!({ "pvTheme": "midnight", "pvBgPreset": "deep-cosmos", "lang": "fa" });
        let snap = resolve_theme_snapshot(&cfg, "light", "tok9");
        let raw = "<!DOCTYPE html><html lang=\"en\"><head><title>D</title></head><body><h1>سلام</h1></body></html>";
        let out = prepare_served_html(raw, &snap, "tok9", 4);
        assert!(out.contains("data-theme=\"dark\""));
        assert!(out.contains("data-palette=\"midnight\""));
        assert!(out.contains("data-has-bg=\"1\""));
        assert!(out.contains("data-bg-tone=\"dark\""));
        assert!(out.contains("lang=\"fa\""));
        assert!(out.contains("dir=\"rtl\""));
        assert!(out.contains("<link id=\"hb-theme-css\" rel=\"stylesheet\" href=\"/dashboard/theme.css?t=tok9&v=4\">"));
        assert!(out.contains("<script id=\"hb-bridge\">"));

        // Re-running should not duplicate injected tags.
        let out2 = prepare_served_html(&out, &snap, "tok9", 5);
        assert_eq!(out2.matches("id=\"hb-theme-css\"").count(), 1);
        assert_eq!(out2.matches("id=\"hb-bridge\"").count(), 1);
    }

    #[test]
    fn scheduler_due_and_error_backoff() {
        assert!(!should_auto_run(false, true, 1.0, 0, 0, 5000));
        assert!(!should_auto_run(true, false, 1.0, 0, 0, 5000));
        assert!(should_auto_run(true, true, 6.0, 0, 0, 5000));
        assert!(!should_auto_run(true, true, 6.0, 1000, 1000, 1000 + 3600));
        assert!(should_auto_run(true, true, 6.0, 1000, 1000, 1000 + 6 * 3600));
        // Failed attempt at t=2000 backs off for 900s (min(interval, 900)).
        assert!(!should_auto_run(true, true, 6.0, 0, 2000, 2500));
        assert!(should_auto_run(true, true, 6.0, 0, 2000, 2901));
    }
}
