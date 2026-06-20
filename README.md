# Terminal-Native Coding Agent

A powerful, lightweight, terminal-native autonomous coding agent built in TypeScript. It uses a Plan-Act-Observe loop powered by Groq's LLaMA 3.3 model to autonomously edit code, read files, and execute shell commands directly in your local environment.

## Features

- **Interactive REPL**: A continuous interactive shell to converse with and issue commands to the agent.
- **Persistent Memory**: The agent remembers previous tasks, instructions, and file context across a single REPL session.
- **Memory Compaction (`compact`)**: A built-in garbage collector for the LLM's context window. It automatically summarizes the agent's history and clears the raw trace to save tokens while retaining high-level project context.
- **Autonomous Tool Execution**: The agent can autonomously use tools to achieve your goals:
  - `read_file`: Read contents of local files.
  - `write_file`: Create or edit local files.
  - `run_shell`: Execute bash/shell commands.
- **Plan-Act-Observe Loop**: The agent maintains a structured Todo list of its plan, executes actions, and observes the results before deciding on the next step.
- **Offline Evaluation**: Includes a built-in evaluation test suite (`eval`) to benchmark the agent against sample tasks.

## Prerequisites

- Node.js (v18+)
- A [Groq API Key](https://console.groq.com/keys)

## Setup

1. **Install Dependencies**
   Navigate to the `code/` directory and install the required npm packages:
   ```bash
   cd code
   npm install
   ```

2. **Configure Environment**
   Create a `.env` file in the `code/` directory and add your Groq API key:
   ```env
   GROQ_API_KEY=gsk_your_api_key_here
   ```

## Usage

Start the interactive REPL:
```bash
cd code
npm start -- --repl
```

### REPL Commands

Inside the agent REPL, you can use the following commands:

- `run <task>`: Give the agent a new task to perform. (e.g., `run create a python script that prints hello world`)
- `compact`: Summarize the agent's recent history and clear its raw tool memory to save tokens.
- `eval`: Run the offline evaluation test suite to print pass/fail counts.
- `help`: Show the help message.
- `quit` / `exit`: Exit the REPL.

### Example Workflow

```text
agent> run create a file called server.js with a basic express server
Starting agent loop for task: create a file called server.js with a basic express server
...
agent> run modify it to run on port 8080 instead
Starting agent loop for task: modify it to run on port 8080 instead
...
agent> compact
Compacting memory (this may take a few seconds)...
[Memory Compacted]
The agent successfully created an Express server in server.js and updated it to run on port 8080.
```

## Architecture

- **Model**: `llama-3.3-70b-versatile` (via Groq API)
- **Harness**: Custom TypeScript harness with `tsx` for execution.
- **Hooks**: Lifecycle hooks (`SessionStart`, `PreToolUse`, `PostToolUse`, `Stop`) for telemetry and extending agent capabilities.
