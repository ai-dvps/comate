# DeepSeek Harness in CoMate

DeepSeek Harness is an experimental Agent for desktop chats that uses the Node 24 runtime bundled with CoMate.

## Set up

Install the pinned TypeScript SDK in a dedicated directory that you control. Its npm dependencies include the matching Harness runtime. On macOS, run the following from a terminal with npm available.

```sh
export COMATE_DEEPSEEK_RUNTIME_DIR="$HOME/.local/share/comate-deepseek"
mkdir -p "$COMATE_DEEPSEEK_RUNTIME_DIR"
npm install --prefix "$COMATE_DEEPSEEK_RUNTIME_DIR" --save-exact @deepseek-ai/dsh-sdk-client@0.2.2-rc.5
```

To use **DeepSeek Official** with `deepseek-v4-flash`, supply your official DeepSeek API key as `DEEPSEEK_API_KEY` in the environment of the CoMate process. On macOS, quit CoMate and launch its executable from the terminal with `COMATE_DEEPSEEK_RUNTIME_DIR` set. Adjust the application path if needed.

```sh
/Applications/Comate.app/Contents/MacOS/Comate
```

On Windows, use an absolute installation path for `$env:COMATE_DEEPSEEK_RUNTIME_DIR`, pass it to `npm install --prefix`, and launch `Comate.exe` from the same PowerShell session. Keep the key out of chat messages and workspace files.

Open **Settings → Agent** to check DeepSeek availability. Then choose **DeepSeek Harness** in **New Chat**. The selection is saved for that chat when the first message is accepted.

## Configure another model provider

In **Settings → Providers**, choose a preset such as **Kimi For Coding** or **BigModel Coding Plan**, or edit your existing Provider. Save its API key, the **DeepSeek Harness model**, and the protocol that matches the enabled endpoint. DeepSeek Harness can route through Anthropic Messages, OpenAI Chat Completions, or OpenAI Responses. Then choose the saved Provider in the chat composer. This uses the saved Provider credential. `DEEPSEEK_API_KEY` applies to **DeepSeek Official**.

## What works in the preview

CoMate displays text after each assistant message is committed. The timeline shows generic tool cards, one-time approvals when Harness requests them, and interactive questions. Harness uses its `workspace-write` permission mode and its own workspace and user skill discovery. CoMate disables optional session-log uploads and Harness telemetry. The model API still receives the conversation content required for inference.

Stop shuts down the current chat's Harness process. The next message resumes the same Harness session after it exits. The CoMate timeline remains readable if the SDK installation or API key is unavailable. Resuming an existing conversation also requires its Harness state in the `deepseek-harness` directory under CoMate's data directory.

The preview defers token-by-token output, image input, the CoMate browser and managed MCP tools, per-chat model overrides, slash commands, fork, and Bot or scheduled chats.
