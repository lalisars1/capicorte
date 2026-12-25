//! release-tool keygen <private key file> <public key file>
//! release-tool sign <private key file> <executable> <version>

use std::{
    error::Error,
    fs::{self, File, OpenOptions},
    io::Write,
};

use minisign::{sign, KeyPair, PublicKey, SecretKeyBox};

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["keygen", private, public] => {
            let pair = KeyPair::generate_unencrypted_keypair()?;
            // Never replaces a key: installed apps only trust the first one
            OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(private)?
                .write_all(pair.sk.to_box(None)?.to_string().as_bytes())?;
            fs::write(public, pair.pk.to_box()?.to_string())?;
        }
        ["sign", private, exe, version] => {
            let key = SecretKeyBox::from_string(&fs::read_to_string(private)?)?
                .into_unencrypted_secret_key()?;
            let public = PublicKey::from_secret_key(&key)?;
            let comment = format!("capicorte {version}");
            let signature = sign(
                Some(&public),
                &key,
                File::open(exe)?,
                Some(&comment),
                Some("Capicorte release"),
            )?;
            print!("{}", signature.into_string());
        }
        _ => return Err("usage: keygen <private> <public> | sign <private> <exe> <version>".into()),
    }
    Ok(())
}
