//! The fonts installed on the computer, for the font picker.

use serde::Serialize;

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledFont {
    name: String,
    /// False for fonts of symbols, which cannot show their own name.
    has_letters: bool,
    /// A style that other programs list as a font of its own. The page only
    /// knows some of them.
    is_variant: bool,
}

/// Read each time, as fonts can be installed while the app is open.
#[tauri::command(async)]
pub fn installed_fonts() -> Result<Vec<InstalledFont>, String> {
    system::read().map(sort).map_err(|error| {
        eprintln!("Could not read the installed fonts: {error}");
        error
    })
}

fn sort(mut fonts: Vec<InstalledFont>) -> Vec<InstalledFont> {
    // Names starting with a dot or an at sign are for the system only
    fonts.retain(|font| !font.name.trim().is_empty() && !font.name.starts_with(['.', '@']));
    fonts.sort_by_cached_key(|font| (font.name.to_lowercase(), font.is_variant, !font.has_letters));
    fonts.dedup_by(|next, first| next.name.to_lowercase() == first.name.to_lowercase());
    fonts
}

#[cfg(windows)]
mod system {
    use super::InstalledFont;
    use windows::{
        core::{w, Result, BOOL},
        Win32::Graphics::DirectWrite::{
            DWriteCreateFactory, IDWriteFactory, IDWriteFont, IDWriteLocalizedStrings,
            DWRITE_FACTORY_TYPE_SHARED, DWRITE_FONT_SIMULATIONS_NONE,
            DWRITE_INFORMATIONAL_STRING_WIN32_FAMILY_NAMES,
        },
    };

    /// In English if possible, as the same project may be opened elsewhere.
    unsafe fn read_name(names: &IDWriteLocalizedStrings) -> Result<String> {
        let (mut index, mut exists) = (0, BOOL::default());
        names.FindLocaleName(w!("en-us"), &mut index, &mut exists)?;
        if !exists.as_bool() {
            index = 0;
        }
        let mut text = vec![0; names.GetStringLength(index)? as usize + 1];
        names.GetString(index, &mut text)?;
        text.pop();
        Ok(String::from_utf16_lossy(&text))
    }

    /// The name other programs show, such as "Arial Black" within "Arial".
    unsafe fn read_short_family(font: &IDWriteFont) -> Result<Option<String>> {
        let (mut names, mut exists) = (None, BOOL::default());
        font.GetInformationalStrings(
            DWRITE_INFORMATIONAL_STRING_WIN32_FAMILY_NAMES,
            &mut names,
            &mut exists,
        )?;
        names
            .filter(|_| exists.as_bool())
            .map(|names| read_name(&names))
            .transpose()
    }

    pub fn read() -> std::result::Result<Vec<InstalledFont>, String> {
        let mut fonts = Vec::new();
        // SAFETY: only calls on the objects that Windows returns, and buffers
        // whose sizes go with them
        unsafe {
            let mut read_all = || -> Result<()> {
                let factory: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?;
                let mut collection = None;
                factory.GetSystemFontCollection(&mut collection, true)?;
                let Some(collection) = collection else {
                    return Ok(());
                };
                for index in 0..collection.GetFontFamilyCount() {
                    // A damaged font does not hide the others
                    let _ = (|| -> Result<()> {
                        let family = collection.GetFontFamily(index)?;
                        let family_name = read_name(&family.GetFamilyNames()?)?;
                        for face in 0..family.GetFontCount() {
                            let font = family.GetFont(face)?;
                            if font.GetSimulations() != DWRITE_FONT_SIMULATIONS_NONE {
                                continue;
                            }
                            let has_letters = !font.IsSymbolFont().as_bool()
                                && font.HasCharacter('a' as u32)?.as_bool();
                            if let Some(name) = read_short_family(&font)? {
                                let is_variant = name != family_name;
                                fonts.push(InstalledFont { name, has_letters, is_variant });
                            }
                            fonts.push(InstalledFont {
                                name: family_name.clone(),
                                has_letters,
                                is_variant: false,
                            });
                        }
                        Ok(())
                    })();
                }
                Ok(())
            };
            read_all().map_err(|error| error.to_string())?;
        }
        Ok(fonts)
    }
}

#[cfg(target_os = "linux")]
mod system {
    use super::InstalledFont;
    use std::process::Command;

    /// The program that comes with fontconfig, which the window needs anyway.
    pub fn read() -> Result<Vec<InstalledFont>, String> {
        let output = Command::new("fc-list")
            .args(["--format", "%{family[0]}\n"])
            .output()
            .map_err(|error| error.to_string())?;
        Ok(String::from_utf8_lossy(&output.stdout)
            .lines()
            .map(|name| InstalledFont {
                name: name.trim().to_owned(),
                has_letters: true,
                is_variant: false,
            })
            .collect())
    }
}

#[cfg(not(any(windows, target_os = "linux")))]
mod system {
    pub fn read() -> Result<Vec<super::InstalledFont>, String> {
        Err("not supported on this system".to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn font(name: &str, has_letters: bool) -> InstalledFont {
        InstalledFont { name: name.to_owned(), has_letters, is_variant: false }
    }

    #[test]
    fn sorts_without_repeating() {
        let fonts = sort(vec![
            font("verdana", true),
            font("Arial", false),
            font("@SimSun", true),
            font("arial", true),
            font(" ", true),
        ]);
        assert_eq!(fonts, [font("arial", true), font("verdana", true)]);
    }

    #[cfg(windows)]
    #[test]
    fn reads_the_ones_of_windows() {
        let fonts = sort(system::read().unwrap());
        for name in ["Arial", "Arial Black", "Segoe UI"] {
            let found = fonts.iter().find(|font| font.name == name);
            assert!(found.is_some_and(|font| font.has_letters), "{name} is missing");
        }
        assert!(fonts.contains(&font("Wingdings", false)));
    }
}
