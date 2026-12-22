// Packs vendor/viewer/ into an in-memory tar embedded in the binary, so the viewer
// libraries (EmbedPDF, foliate-js) need no install step and no network.
use std::fs;
use std::path::{Path, PathBuf};

fn walk(dir: &Path, rel: &str, out: &mut Vec<(String, PathBuf)>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    let mut entries: Vec<_> = rd.flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for e in entries {
        let name = e.file_name().to_string_lossy().into_owned();
        let path = e.path();
        let r = if rel.is_empty() { name } else { format!("{rel}/{name}") };
        if path.is_dir() {
            walk(&path, &r, out);
        } else {
            out.push((r, path));
        }
    }
}

fn main() {
    println!("cargo:rerun-if-changed=vendor/viewer");
    let src = Path::new("vendor/viewer");
    let mut files = Vec::new();
    walk(src, "", &mut files);
    let mut tar: Vec<u8> = Vec::new();
    for (_, path) in &files {
        println!("cargo:rerun-if-changed={}", path.display());
    }
    for (name, path) in &files {
        let data = fs::read(path).expect("read vendor file");
        let mut header = [0u8; 512];
        let nb = name.as_bytes();
        let n = nb.len().min(100);
        header[..n].copy_from_slice(&nb[..n]);
        let size = format!("{:011o}\0", data.len());
        header[124..136].copy_from_slice(size.as_bytes());
        let mode = format!("{:07o}\0", if name.ends_with(".wasm") || name.ends_with(".js") || name.ends_with(".html") { 0o644 } else { 0o644 });
        header[100..108].copy_from_slice(mode.as_bytes());
        header[156] = b'0';
        // checksum: spaces while summing
        for b in header.iter_mut().skip(148).take(8) { *b = b' '; }
        let sum: u32 = header.iter().map(|&b| b as u32).sum();
        let ck = format!("{:06o}\0 ", sum);
        header[148..156].copy_from_slice(ck.as_bytes());
        tar.extend_from_slice(&header);
        tar.extend_from_slice(&data);
        let pad = (512 - (data.len() % 512)) % 512;
        tar.extend(std::iter::repeat(0u8).take(pad));
    }
    tar.extend_from_slice(&[0u8; 1024]);
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("viewer.tar");
    fs::write(out, tar).expect("write viewer.tar");
}
