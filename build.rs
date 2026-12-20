//! Windows resource step: turn assets/icon.png into a multi-size .ico and link it into the
//! executable with windres (present in the WinLibs MinGW toolchain used for the GNU target).
//! Skipped silently when windres is unavailable, so MSVC builds still work (no exe icon).

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;

fn resize_rgba(px: &[u8], w: u32, h: u32, size: u32) -> Vec<u8> {
    let mut out = vec![0u8; (size * size * 4) as usize];
    for y in 0..size {
        let y0 = (y as f64 * h as f64 / size as f64).floor() as u32;
        let y1 = (((y + 1) as f64 * h as f64 / size as f64).ceil() as u32).min(h).max(y0 + 1);
        for x in 0..size {
            let x0 = (x as f64 * w as f64 / size as f64).floor() as u32;
            let x1 = (((x + 1) as f64 * w as f64 / size as f64).ceil() as u32).min(w).max(x0 + 1);
            let (mut r, mut g, mut b, mut a, mut n) = (0u64, 0u64, 0u64, 0u64, 0u64);
            for sy in y0..y1 {
                for sx in x0..x1 {
                    let i = ((sy * w + sx) * 4) as usize;
                    r += px[i] as u64;
                    g += px[i + 1] as u64;
                    b += px[i + 2] as u64;
                    a += px[i + 3] as u64;
                    n += 1;
                }
            }
            let n = n.max(1);
            let o = ((y * size + x) * 4) as usize;
            out[o] = (r / n) as u8;
            out[o + 1] = (g / n) as u8;
            out[o + 2] = (b / n) as u8;
            out[o + 3] = (a / n) as u8;
        }
    }
    out
}

fn png_bytes(rgba: &[u8], size: u32) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, size, size);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        let mut wr = enc.write_header().ok()?;
        wr.write_image_data(rgba).ok()?;
    }
    Some(out)
}

fn make_ico(png_path: &Path, dest: &Path) -> Option<()> {
    let bytes = std::fs::read(png_path).ok()?;
    let mut dec = png::Decoder::new(std::io::Cursor::new(&bytes));
    dec.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = dec.read_info().ok()?;
    let mut buf = vec![0u8; reader.output_buffer_size()?];
    let info = reader.next_frame(&mut buf).ok()?;
    let (w, h) = (info.width, info.height);
    let src: Vec<u8> = match info.color_type {
        png::ColorType::Rgba => buf[..info.buffer_size()].to_vec(),
        png::ColorType::Rgb => buf[..info.buffer_size()]
            .chunks_exact(3)
            .flat_map(|c| [c[0], c[1], c[2], 255])
            .collect(),
        _ => return None,
    };
    if src.len() != (w * h * 4) as usize {
        return None;
    }
    let sizes = [16u32, 24, 32, 48, 64, 256];
    let mut images: Vec<(u32, Vec<u8>)> = Vec::new();
    for s in sizes {
        let rgba = resize_rgba(&src, w, h, s);
        if let Some(png) = png_bytes(&rgba, s) {
            images.push((s, png));
        }
    }
    let mut ico = Vec::new();
    ico.extend_from_slice(&0u16.to_le_bytes()); // reserved
    ico.extend_from_slice(&1u16.to_le_bytes()); // type: icon
    ico.extend_from_slice(&(images.len() as u16).to_le_bytes());
    let mut offset = 6 + 16 * images.len() as u32;
    for (s, png) in &images {
        ico.push(if *s >= 256 { 0 } else { *s as u8 }); // width
        ico.push(if *s >= 256 { 0 } else { *s as u8 }); // height
        ico.push(0); // palette
        ico.push(0); // reserved
        ico.extend_from_slice(&1u16.to_le_bytes()); // planes
        ico.extend_from_slice(&32u16.to_le_bytes()); // bpp
        ico.extend_from_slice(&(png.len() as u32).to_le_bytes());
        ico.extend_from_slice(&offset.to_le_bytes());
        offset += png.len() as u32;
    }
    for (_, png) in &images {
        ico.extend_from_slice(png);
    }
    std::fs::write(dest, &ico).ok()?;
    Some(())
}

fn main() {
    println!("cargo:rerun-if-changed=assets/icon.png");
    println!("cargo:rerun-if-changed=build.rs");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    let ico = out.join("icon.ico");
    if make_ico(Path::new("assets/icon.png"), &ico).is_none() {
        return;
    }
    // Only the GNU toolchain (MinGW windres) embeds resources automatically here.
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() != Ok("gnu") {
        return;
    }
    let rc = out.join("app.rc");
    let ico_str = ico.to_string_lossy().replace('\\', "/");
    let mut f = match std::fs::File::create(&rc) {
        Ok(f) => f,
        Err(_) => return,
    };
    let _ = writeln!(f, "1 ICON \"{}\"", ico_str);
    drop(f);
    let obj = out.join("app_icon.o");
    let status = Command::new("windres")
        .arg("-i")
        .arg(&rc)
        .arg("-o")
        .arg(&obj)
        .arg("-O")
        .arg("coff")
        .status();
    match status {
        Ok(s) if s.success() => println!("cargo:rustc-link-arg={}", obj.display()),
        _ => println!("cargo:warning=windres unavailable; building without an embedded exe icon"),
    }
}
