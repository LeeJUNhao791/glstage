# Security Policy

## Supported versions

`glstage` is currently in preview (`0.1.0-preview.1`). Security fixes are applied to the `main` branch and included in subsequent releases.

## Security boundaries and threat model

`glstage` enforces explicit runtime boundaries, but it is **not a security sandbox**:

- **Loopback-only server**: During rendering, `glstage` starts an ephemeral local HTTP server bound to loopback that serves only allowlisted package resources (viewer scripts and local Draco/KTX2 decoders) and the bytes of the specified input file. Do not expose this server to any network.
- **Browser network guard**: All network requests outside the per-run loopback origin and embedded `data:` resources are blocked. Rendering never downloads browsers, remote textures, or external buffers.
- **Local-only GLB input**: Only local, self-contained glTF 2.0 `.glb` files up to 128 MiB are accepted. External file references and URLs are rejected.
- **Explicit UNC path rejection**: Input and output paths reject explicit UNC shares (slash, backslash, and extended UNC forms) before asset or report filesystem I/O. Ordinary local drive paths and local `\\?\<Drive>:\...` paths are accepted. Mapped network drives and symlinks are **not** resolved into a filesystem sandbox; always pass genuinely local paths.
- **Non-sandbox preview notice**: This preview executes headless Chromium, WebGL/SwiftShader, and WASM decoders against local binary inputs. It is **not** designed to isolate hostile, untrusted, or adversarial GLB files. Run `glstage` inside an external OS/container sandbox if you must inspect untrusted assets.

## Reporting a vulnerability

If you discover a security vulnerability in `glstage` (for example, a loopback/network-guard bypass, path-handling bug, or unexpected filesystem access):

1. **Do not** open a public issue with exploit payloads or sensitive reproduction details.
2. Report it privately via GitHub Security Advisories on the `LeeJUNhao791/glstage` repository (**Security** → **Advisories** → **Report a vulnerability**). If private advisories are unavailable, open a minimal issue asking for a private contact channel without disclosing exploit details.
3. Include:
   - `glstage` version or commit SHA
   - Node.js, OS, and Chromium versions
   - Minimal reproduction steps and expected vs. actual behavior
   - Impact assessment (e.g., network guard bypass, unintended file read/write)

We will acknowledge reports and coordinate remediation and disclosure as promptly as possible.
