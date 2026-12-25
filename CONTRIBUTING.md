# Contributing to OrchestraAI

Thanks for considering a contribution.

## Before opening an issue

- Search existing issues for the same problem.
- Include the OrchestraAI version, operating system, Node.js version, selected backend, and the smallest reproducible set of steps.
- Remove API keys, personal information, private prompts, file contents, and other sensitive material from logs or screenshots.

## Before opening a pull request

1. Keep changes focused and explain the problem they solve.
2. Preserve the Electron security model: keep `contextIsolation` and `sandbox` enabled, `nodeIntegration` and `webviewTag` disabled, and expose only the minimum required API through `preload.js`.
3. Do not commit API keys, local run history, `.env` files, generated reports, or `node_modules`.
4. Add or update tests when behavior changes.
5. Run the checks below and include the results in the pull request description.

```bash
npm test
```

For UI changes, include before/after screenshots where practical. For provider changes, document the endpoint format and any provider-specific request behavior without publishing credentials.

## Pull request description

Please include:

- What changed and why.
- How the change was tested.
- Any known limitations or compatibility impact.
- Screenshots for visible UI changes, if applicable.

By submitting a contribution, you agree that it may be distributed under the repository's MIT License.
