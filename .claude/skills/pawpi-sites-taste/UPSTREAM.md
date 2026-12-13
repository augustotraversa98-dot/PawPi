# Upstream

- Source: https://github.com/Leonxlnx/taste-skill, commit `952435f63acece7d2fcb4b4d3c1786c1c43603e0`
  (2026-11-27), tasteskill 2.5.1. MIT licence, copied in `LICENSE`.
- Copied unchanged: `skills/taste-skill/references/*.md` → `references/`.
- `SKILL.md` here is PawPi's own, written for PawPi Sites; it is not the upstream SKILL.md.

## Review before copying (2026-12-13)

Read the installer, the plugin manifests, the CI workflow and every script for process spawning, network calls,
environment and credential access, hidden Unicode and obfuscated code. Nothing malicious found:

- `install.sh` only symlinks the skill folder into `~/.claude/skills` or `~/.codex/skills`.
- The scripts spawn headless Chrome on 127.0.0.1 to screenshot and check pages, and `ffmpeg` to convert images.
- Network calls go to public image and map sources (Wikimedia Commons, picsum, OpenStreetMap Overpass) and icon
  files on GitHub, to fetch pictures for the page being built. No credentials or files are sent anywhere.
- No reads of SSH keys, cloud credentials or tokens; no `eval` of downloaded code.

## Left out on purpose

- **The upstream `Stop` hook.** The upstream SKILL.md frontmatter registers a hook that runs `node gate.mjs` (and
  headless Chrome, up to 10 minutes) every time the agent stops, looking for the script in several folders
  including `~/.claude/skills`. Not malicious, but code that runs on every stop should not ride in with a design
  guide.
- **All scripts and assets** (about 40 MB): 900+ third-party brand logos, stock photographs, WebGL effects and
  Chrome checkers. PawPi sites use the business's own photos, self-hosted fonts and no third-party requests, and
  our checks are the vitest suite and Playwright.

To refresh: re-read the upstream diff the same way, then copy `references/*.md` again and update the commit above.
