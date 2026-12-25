# Security Policy

## Supported version

Security reports should target the latest public source release. Older copies may not receive fixes.

## Reporting a vulnerability

Please do not publish exploitable vulnerability details in a public issue.

Use GitHub's **Private vulnerability reporting** feature on the repository if the maintainer has enabled it. If that option is unavailable, contact the repository owner through their GitHub profile and ask for a private reporting channel.

Include the affected version, operating system, impact, reproduction steps, and a suggested mitigation where possible. Do not include real API keys, private prompts, or other secrets.

## Scope notes

OrchestraAI handles user-provided API credentials, prompt content, local files, and locally stored run history. Reports involving credential exposure, unintended file access, unsafe custom endpoint handling, renderer-to-main IPC, or prompt/output rendering are particularly relevant.
