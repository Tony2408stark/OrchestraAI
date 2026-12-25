# OrchestraAI

**OrchestraAI v6.1.0 — Public Edition** is an Electron desktop application for orchestrating a Mixture-of-Agents (MoA) workflow. It turns a master prompt into an editable specialist flowchart, runs tasks across configured AI backends, optionally performs an adversarial review, and combines the results into a final deliverable.

The project is designed for people who want to combine hosted API models, local models, and manual copy/paste workflows in one desktop interface.

> **Status:** Public source release. The project currently ships as source code; prebuilt installers and signed binaries are not included.

## Features

- **Visual MoA flowchart:** Generate and edit specialist roles, task prompts, complexity levels, model assignments, and routing before execution.
- **Hosted API providers:** Bring your own keys for Google Gemini, Groq, OpenRouter, or a custom OpenAI-compatible endpoint.
- **Local model backends:** Connect to LM Studio or Ollama. Default endpoints use loopback addresses; custom server URLs can be configured.
- **Copy/paste-assisted execution:** Copy prepared specialist prompts into another AI interface and paste the response back. This mode does not automate a browser.
- **Optional adversarial review:** Run a critique pass over specialist outputs before final synthesis.
- **Report export:** Export Markdown reports, HTML slide decks, and other supported output formats from the application.
- **Run history:** Review and manage recent runs stored locally on the machine.
- **Three visual themes:** Obsidian, Helios, and Daylight.

## Requirements

- Windows 10/11 is the primary documented desktop target.
- Node.js **22.12.0 or newer** and npm.
- Internet access for installing Electron and using hosted API providers.
- For local inference, install and run either [LM Studio](https://lmstudio.ai/) or [Ollama](https://ollama.com/) separately.

The project includes a Windows launcher. macOS and Linux can be attempted through the npm commands below, but GUI operation has not been independently validated on every distribution or desktop environment.

## Quick start

### Windows

1. Install Node.js 22.12.0 or newer from [nodejs.org](https://nodejs.org/).
2. Clone this repository:

   ```powershell
   git clone https://github.com/<YOUR_GITHUB_USERNAME>/OrchestraAI.git
   cd OrchestraAI
   ```

3. Install dependencies and launch:

   ```powershell
   npm install
   npm start
   ```

   Alternatively, double-click `install-and-run.bat`. After the first successful installation, `run.bat` starts the application.

### macOS / Linux

From the repository directory:

```bash
npm install
npm start
```

## First-run setup

1. Choose a backend in the left sidebar: LM Studio, Ollama, Free API, or Built-in.
2. For **LM Studio**, start its local server and select a loaded model. The default API base URL is `http://127.0.0.1:1234/v1`.
3. For **Ollama**, make sure its local service is running. The default URL is `http://127.0.0.1:11434`.
4. For a hosted provider, open **Free APIs** and enter your own provider key. Check the provider's current model list and account limits; free-tier availability, model names, and quotas can change.
5. Enter a master prompt, review the generated flowchart, adjust task assignments if required, and run the workflow.

The Built-in option is a lightweight planner and should not be confused with a language model capable of generating the final answer. Use a worker backend or copy/paste execution to obtain specialist responses.

## Development

Install dependencies:

```bash
npm install
```

Run the application:

```bash
npm start
```

Run the automated tests:

```bash
npm test
```

The tests cover planner and prompt construction, output-state handling, history recovery, API-key storage behavior, renderer/preload/IPC channel parity, provider defaults, and selected UI/security configuration invariants. They are unit and source-level checks; they are **not** a full Electron GUI, penetration, or cross-platform acceptance test.

## Project structure

```text
OrchestraAI/
├── main.js                   # Electron main process and IPC handlers
├── preload.js                # Narrow renderer API bridge
├── package.json
├── install-and-run.bat       # Windows install + launch helper
├── run.bat                   # Windows launch helper
├── router/
│   ├── builtin.js            # Built-in planner
│   ├── free-api.js           # Hosted OpenAI-compatible API providers
│   ├── history.js            # Local run-history persistence
│   ├── keystore.js           # Local API-key persistence
│   ├── lmstudio.js           # LM Studio backend
│   ├── ollama.js             # Ollama backend
│   └── shared.js             # Shared prompt and response utilities
├── renderer/
│   ├── index.html
│   ├── app.js
│   ├── styles.css
│   └── modules/              # UI state, history, markdown, and provider modules
└── tests/
    └── orchestra.test.js
```

## Data handling, privacy, and security

Read this section before using real credentials or confidential prompts.

- **Hosted providers receive the content sent to them.** When a hosted API worker, router, auditor, or synthesizer is selected, the relevant prompts, attached text, and/or model outputs are sent to that provider. Review the provider's privacy and retention terms. A custom API base URL sends requests to the endpoint you configure.
- **Local inference is only local when the configured endpoint is local.** The default LM Studio and Ollama URLs use `127.0.0.1`, but the application allows custom URLs. Verify the URL and selected backend before sending sensitive data.
- **API-key storage depends on the platform backend.** The application uses Electron `safeStorage` when encryption is reported as available. The current implementation falls back to storing the key value without encryption when `safeStorage` is unavailable. On such a system, do not store a sensitive production key in the app; use a restricted, revocable key or avoid hosted APIs until this behavior is changed.
- **Run history is stored locally as JSON.** It can contain master prompts, plans, specialist responses, and final reports. The history file is not encrypted by this application. Clear history from the UI and protect your operating-system account/device accordingly.
- **Attachments:** selected text/code files are read by the Electron main process. Text files up to 120 KB are included inline; larger text files are identified but not embedded. Only attach material you are authorized to share with the selected model provider.
- **No browser automation is included.** The copy/paste workflow is manual. Network requests are used for the configured model endpoints and local model servers.

The application enables Electron context isolation and sandboxing, disables renderer Node integration and `webviewTag`, and validates IPC calls against the main window. These controls reduce attack surface but are not a guarantee that the application is vulnerability-free. Do not treat this project as independently security-audited.

## Known limitations

- No packaged installer, auto-updater, or code-signed release is included.
- Hosted-provider free tiers and model availability are controlled by their respective providers.
- Custom endpoints are powerful but require the user to verify the destination and trust it with the supplied key and prompt data.
- The automated test suite does not replace manual testing of real providers, local model servers, or all desktop operating systems.
- API-key persistence can fall back to plaintext if Electron `safeStorage` is unavailable; see the security notes above.

## Contributing

Bug reports, documentation improvements, and focused pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting changes. To publish your own fork or the initial repository, follow [PUBLISHING.md](PUBLISHING.md). Please do not include API keys, private prompts, personal data, or unredacted logs in issues.

## License

Distributed under the [MIT License](LICENSE).

## Third-party names

OrchestraAI is an independent project. It is not affiliated with, endorsed by, or sponsored by Google, Groq, OpenRouter, LM Studio, Ollama, Electron, or any model provider. Product and model names are used only to identify compatible services.
