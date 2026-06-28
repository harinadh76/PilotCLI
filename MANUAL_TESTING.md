# PilotCLI - Manual Testing Guide

This document contains a comprehensive suite of manual test cases to verify all the core functionalities and new enhancements of the PilotCLI agent. 

To begin testing, navigate to the `code` directory and start the REPL:
```bash
cd code
npm run pilotcli
```

---

## 1. Dynamic Configuration Test
**Goal**: Verify that you can change the model and API keys on the fly.
- [ ] Type `status` and verify it prints your current URL, Model, and API key status.
- [ ] Type `model llama3-8b-8192` (or another valid model name).
- [ ] Type `status` again and verify the model name has updated.
- [ ] Type `model llama-3.3-70b-versatile` to revert back to the main model.

## 2. Chat Mode Test
**Goal**: Verify that the LLM can respond conversationally without triggering tool loops.
- [ ] Type `chat Hello! What is your name and what can you do?`
- [ ] **Expected Result**: The LLM responds instantly with a conversational message. No `[AGENT REQUEST]` or tool execution should occur.

## 3. Basic Agent Loop & Context-Aware Tools Test
**Goal**: Verify the agent can read directories and search for files.
- [ ] Type `run What files are in this directory? List them out.`
- [ ] **Expected Result**: The agent should propose using `list_dir`. Approve it (`y`). It should correctly list files like `package.json` and `src/`.
- [ ] Type `run Can you search for the word 'LiveModel' in the src directory using grep?`
- [ ] **Expected Result**: The agent should propose `grep_search`. Approve it. It should find occurrences in `model.ts` and `repl.ts`.

## 4. Surgical Editing Test (`edit_file`)
**Goal**: Verify the agent can edit specific lines rather than replacing whole files.
- [ ] Type `run Create a file called testing123.txt and put 5 lines of random text in it.`
- [ ] Approve the `write_file` command.
- [ ] Type `run Now change ONLY line 3 of testing123.txt to say "THIS LINE WAS SURGICALLY EDITED".`
- [ ] **Expected Result**: The agent should propose `edit_file` with a start and end line of `3`. Approve it. Open the file manually to verify line 3 changed.

## 5. Web Search Integration Test
**Goal**: Verify the agent can fetch information from the internet.
- [ ] Type `run Can you search the web for the definition of 'Model Context Protocol' and tell me what it is?`
- [ ] **Expected Result**: The agent proposes `search_web`. Approve it. The agent summarizes the DuckDuckGo response for you.

## 6. Interactive Tool Editing (Interception) Test
**Goal**: Verify you can manually rewrite an agent's terminal command before it runs.
- [ ] Type `run Execute a shell command that echoes 'Hello from the agent'`
- [ ] **Expected Result**: The prompt `Approve this action? (y/n/e to edit)` appears.
- [ ] Type `e`.
- [ ] **Expected Result**: Your terminal text editor (`nano` or `$EDITOR`) opens with a JSON file.
- [ ] **Action**: Change the shell command string in the JSON from `"echo 'Hello from the agent'"` to `"echo 'HELLO FROM THE HUMAN INTERCEPTOR'"`. Save and exit the editor.
- [ ] **Expected Result**: The terminal executes the human-edited command instead of the agent's original command.

## 7. Session Saving & Loading Test
**Goal**: Verify you can pause and resume complex tasks safely.
- [ ] Type `chat I love the color purple.`
- [ ] Type `save test_session`
- [ ] **Expected Result**: It prints `[Saved session to /.../.sessions/test_session.json]`.
- [ ] Type `quit` to exit the CLI entirely.
- [ ] Start the CLI again: `npm run pilotcli`.
- [ ] Type `chat what is my favorite color?` (It should fail/forget).
- [ ] Type `load test_session`
- [ ] Type `chat what is my favorite color?`
- [ ] **Expected Result**: The LLM answers "Purple" because the chat history was restored.

## 8. Memory Compaction Test
**Goal**: Verify the token garbage collector works.
- [ ] Type `compact`
- [ ] **Expected Result**: A brief pause, followed by `[Memory Compacted]`. If you run a task immediately after, the agent should still remember the high-level context of what you did.

## 9. Auto-Evals Test
**Goal**: Verify the LLM can generate and grade its own tests.
- [ ] If `eval_tasks.json` exists in your folder, delete it manually first.
- [ ] Type `eval`
- [ ] **Expected Result**: 
  1. It prints "No eval_tasks.json found. Asking LLM to synthetically generate tasks..."
  2. It generates tasks based on your files.
  3. It executes them.
  4. It prints `[EVAL RESULT] PASSED` or `FAILED` based on the LLM-as-a-Judge evaluation.
