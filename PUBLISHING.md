# Publishing OrchestraAI on GitHub

This guide assumes you want a public repository named `OrchestraAI`.

## 1. Review the source before making it public

- Read `README.md`, `SECURITY.md`, and `LICENSE`.
- Confirm that you own or have permission to publish every source file and asset.
- Search for API keys, passwords, personal information, private prompts, local paths, and machine-specific data.
- Do not add `node_modules`, local run history, API-key JSON files, `.env` files, or generated reports.
- Run `npm install` to install the exact Electron version and generate `package-lock.json`, then run `npm test` and confirm it passes. Keep the generated lockfile in the repository.
- Be aware that this version may store API keys in plaintext if Electron `safeStorage` is unavailable; run history is also stored as plaintext JSON. See the README's data-handling section.

## 2. Extract the project

Extract the ZIP so that the repository root is the `OrchestraAI` folder containing `package.json`, `main.js`, `renderer/`, `router/`, and `tests/`.

Open PowerShell or Terminal in that folder. Do not initialize Git from the parent folder. Run `npm install` and `npm test` here first; `npm install` creates the dependency lockfile that should be committed.

## 3. Create an empty GitHub repository

On GitHub, create a new repository named `OrchestraAI`. Choose **Public** only after completing the review above.

For the cleanest first push, do not initialize the remote repository with a README, `.gitignore`, or license. Those files already exist locally.

## 4. Initialize Git and push

Replace `<YOUR_GITHUB_USERNAME>` with your GitHub username:

```bash
git init
git add .
git status --short
git diff --cached --stat
git commit -m "Release OrchestraAI v6.1.0"
git branch -M main
git remote add origin https://github.com/<YOUR_GITHUB_USERNAME>/OrchestraAI.git
git push -u origin main
```

Inspect the output of `git status --short` before committing. If you see `node_modules`, `.env`, an API-key file, local history, or personal data, stop and remove it from the staging area before pushing.

### Alternative: GitHub CLI

After authenticating with `gh auth login`, run this from the project root instead of the remote-creation and push steps above:

```bash
gh repo create OrchestraAI --public --source . --remote origin --push
```

Use `--private` instead of `--public` if you want to publish privately first.

## 5. Finish the repository settings

On the GitHub repository page:

1. Set a clear description, for example: `Electron desktop Mixture-of-Agents orchestrator with hosted APIs, local models, and manual copy/paste workflows.`
2. Add topics: `electron`, `mixture-of-agents`, `ai-orchestration`, `lm-studio`, `ollama`, `openai-compatible-api`, `desktop-app`, `javascript`.
3. Confirm the MIT license is appropriate for the project and that the copyright notice is correct.
4. Enable GitHub Actions and confirm the `Tests` workflow passes.
5. Enable private vulnerability reporting in the repository's Security settings if available.
6. Run the app and add genuine screenshots to the README (main flowchart, provider settings, and completed report). Do not use mock screenshots that imply functionality not present in the app.

## 6. Create the v6.1.0 release

After the first push:

```bash
git tag -a v6.1.0 -m "OrchestraAI v6.1.0"
git push origin v6.1.0
```

Then open **Releases → Draft a new release** on GitHub, choose the `v6.1.0` tag, set the title to `OrchestraAI v6.1.0 — Public Edition`, and use the relevant notes from `CHANGELOG.md`.

Do not upload API keys, local history, `.env` files, or your original development ZIP as a source asset. If you later publish a packaged application, build and test it separately for each target operating system and document its checksum and signing status.
