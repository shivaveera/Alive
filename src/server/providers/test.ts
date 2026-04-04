import {
  type AIProvider,
  type ModelInfo,
  type SendMessageOptions,
  type SendMessageWithToolsOptions,
  type StreamChunk,
  type ToolCallableProvider,
  type ToolCallResponse,
} from "./base";

function latestUserPrompt(messages: Array<{ role: string; content: string }>) {
  return [...messages].reverse().find((message) => message.role === "user")?.content ?? "";
}

function extractTeam(prompt: string) {
  const lines = prompt.split("\n");
  return lines
    .map((line) => line.match(/^- (.+) \((.+)\)$/))
    .filter(Boolean)
    .map((match) => ({
      name: match?.[1] ?? "",
      role: match?.[2] ?? "",
    }))
    .filter((agent) => agent.name && agent.role);
}

function extractTask(prompt: string) {
  const match = prompt.match(/YOUR TASK:\n([\s\S]*?)(?:\n\nWORKSPACE TREE:|\n\nRules:|$)/);
  return match?.[1]?.trim() ?? prompt;
}

function renderTodoAppFiles() {
  return [
    [
      "json:todo-app/frontend/package.json",
      JSON.stringify(
        {
          name: "todo-frontend",
          private: true,
          scripts: { dev: "vite", build: "tsc && vite build" },
          dependencies: { react: "^18.3.1", "react-dom": "^18.3.1" },
        },
        null,
        2,
      ),
    ],
    [
      "tsx:todo-app/frontend/src/App.tsx",
      `import { useMemo, useState } from "react";
import { TodoFilter } from "./components/TodoFilter";
import { TodoInput } from "./components/TodoInput";
import { TodoList } from "./components/TodoList";
import type { Todo, TodoFilterValue, TodoPriority } from "./types";

const initialTodos: Todo[] = [];

export default function App() {
  const [todos, setTodos] = useState<Todo[]>(initialTodos);
  const [filter, setFilter] = useState<TodoFilterValue>("all");

  const addTodo = (text: string, priority: TodoPriority = "medium") => {
    setTodos((current) => [
      ...current,
      { id: crypto.randomUUID(), text, completed: false, priority },
    ]);
  };

  const toggleTodo = (id: string) => {
    setTodos((current) =>
      current.map((todo) =>
        todo.id === id ? { ...todo, completed: !todo.completed } : todo,
      ),
    );
  };

  const deleteTodo = (id: string) => {
    setTodos((current) => current.filter((todo) => todo.id !== id));
  };

  const visibleTodos = useMemo(() => {
    if (filter === "active") return todos.filter((todo) => !todo.completed);
    if (filter === "completed") return todos.filter((todo) => todo.completed);
    return todos;
  }, [filter, todos]);

  const remaining = todos.filter((todo) => !todo.completed).length;

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-6 p-6">
      <header className="space-y-2">
        <p className="text-sm font-medium uppercase tracking-[0.3em] text-slate-500">A-LIVE</p>
        <h1 className="text-4xl font-semibold text-slate-900">Todo App</h1>
      </header>
      <TodoInput onAdd={addTodo} />
      <TodoFilter filter={filter} remaining={remaining} onChange={setFilter} />
      <TodoList todos={visibleTodos} onToggle={toggleTodo} onDelete={deleteTodo} />
    </main>
  );
}`,
    ],
    [
      "tsx:todo-app/frontend/src/components/TodoInput.tsx",
      `import { FormEvent, useState } from "react";
import type { TodoPriority } from "../types";

export function TodoInput({ onAdd }: { onAdd: (text: string, priority: TodoPriority) => void }) {
  const [text, setText] = useState("");
  const [priority, setPriority] = useState<TodoPriority>("medium");

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    onAdd(text.trim(), priority);
    setText("");
    setPriority("medium");
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:flex-row">
      <input
        value={text}
        onChange={(event) => setText(event.target.value)}
        className="flex-1 rounded-xl border border-slate-200 px-4 py-3"
        placeholder="Add a task"
      />
      <select
        value={priority}
        onChange={(event) => setPriority(event.target.value as TodoPriority)}
        className="rounded-xl border border-slate-200 px-3 py-3"
      >
        <option value="low">Low</option>
        <option value="medium">Medium</option>
        <option value="high">High</option>
      </select>
      <button className="rounded-xl bg-slate-900 px-5 py-3 font-medium text-white">Add</button>
    </form>
  );
}`,
    ],
    [
      "tsx:todo-app/frontend/src/components/TodoList.tsx",
      `import { TodoItem } from "./TodoItem";
import type { Todo } from "../types";

export function TodoList({
  todos,
  onToggle,
  onDelete,
}: {
  todos: Todo[];
  onToggle: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  if (todos.length === 0) {
    return <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-slate-500">No todos yet.</div>;
  }

  return (
    <div className="space-y-3">
      {todos.map((todo) => (
        <TodoItem key={todo.id} todo={todo} onToggle={onToggle} onDelete={onDelete} />
      ))}
    </div>
  );
}`,
    ],
    [
      "tsx:todo-app/frontend/src/components/TodoItem.tsx",
      `import type { Todo } from "../types";

const priorityClass = {
  low: "bg-emerald-100 text-emerald-700",
  medium: "bg-amber-100 text-amber-700",
  high: "bg-rose-100 text-rose-700",
};

export function TodoItem({
  todo,
  onToggle,
  onDelete,
}: {
  todo: Todo;
  onToggle: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
      <label className="flex items-center gap-3">
        <input type="checkbox" checked={todo.completed} onChange={() => onToggle(todo.id)} />
        <span className={todo.completed ? "line-through text-slate-400" : "text-slate-800"}>{todo.text}</span>
        <span className={\`rounded-full px-2 py-1 text-xs font-medium \${priorityClass[todo.priority]}\`}>{todo.priority}</span>
      </label>
      <button onClick={() => onDelete(todo.id)} className="rounded-lg px-3 py-2 text-sm text-slate-500 hover:bg-slate-100">Delete</button>
    </div>
  );
}`,
    ],
    [
      "tsx:todo-app/frontend/src/components/TodoFilter.tsx",
      `import type { TodoFilterValue } from "../types";

const filters: TodoFilterValue[] = ["all", "active", "completed"];

export function TodoFilter({
  filter,
  remaining,
  onChange,
}: {
  filter: TodoFilterValue;
  remaining: number;
  onChange: (value: TodoFilterValue) => void;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:flex-row md:items-center md:justify-between">
      <div className="flex gap-2">
        {filters.map((value) => (
          <button
            key={value}
            onClick={() => onChange(value)}
            className={\`rounded-full px-3 py-1.5 text-sm capitalize \${filter === value ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600"}\`}
          >
            {value}
          </button>
        ))}
      </div>
      <p className="text-sm text-slate-500">{remaining} active items left</p>
    </div>
  );
}`,
    ],
    [
      "ts:todo-app/frontend/src/types.ts",
      `export type TodoPriority = "low" | "medium" | "high";
export type TodoFilterValue = "all" | "active" | "completed";

export interface Todo {
  id: string;
  text: string;
  completed: boolean;
  priority: TodoPriority;
}`,
    ],
    [
      "json:todo-app/backend/package.json",
      JSON.stringify(
        {
          name: "todo-backend",
          private: true,
          scripts: { dev: "tsx src/index.ts", build: "tsc -p tsconfig.json" },
          dependencies: { express: "^4.21.0" },
        },
        null,
        2,
      ),
    ],
    [
      "ts:todo-app/backend/src/types.ts",
      `export type TodoPriority = "low" | "medium" | "high";

export interface Todo {
  id: string;
  text: string;
  completed: boolean;
  priority: TodoPriority;
}`,
    ],
    [
      "ts:todo-app/backend/src/routes/todos.ts",
      `import { Router } from "express";
import type { Todo } from "../types";

const router = Router();
const todos: Todo[] = [];

router.get("/", (_req, res) => {
  res.json(todos);
});

router.post("/", (req, res) => {
  const text = String(req.body?.text ?? "").trim();
  if (!text || text.length > 200) {
    return res.status(400).json({ error: "Todo text must be between 1 and 200 characters." });
  }
  const todo: Todo = {
    id: crypto.randomUUID(),
    text,
    completed: false,
    priority: req.body?.priority === "high" || req.body?.priority === "low" ? req.body.priority : "medium",
  };
  todos.push(todo);
  res.status(201).json(todo);
});

router.patch("/:id", (req, res) => {
  const todo = todos.find((item) => item.id === req.params.id);
  if (!todo) {
    return res.status(404).json({ error: "Todo not found." });
  }
  if (typeof req.body?.completed === "boolean") {
    todo.completed = req.body.completed;
  }
  if (req.body?.priority === "low" || req.body?.priority === "medium" || req.body?.priority === "high") {
    todo.priority = req.body.priority;
  }
  res.json(todo);
});

router.delete("/:id", (req, res) => {
  const index = todos.findIndex((item) => item.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: "Todo not found." });
  }
  todos.splice(index, 1);
  res.status(204).send();
});

export { router as todosRouter };
`,
    ],
    [
      "ts:todo-app/backend/src/index.ts",
      `import express from "express";
import { todosRouter } from "./routes/todos";

const app = express();
app.use(express.json());
app.use("/api/todos", todosRouter);

app.listen(3001, () => {
  console.log("Todo backend listening on 3001");
});
`,
    ],
    [
      "md:todo-app/README.md",
      `# Todo App

Deterministic test fixture generated by the Agent Orchestrator test provider.
`,
    ],
  ]
    .map(([info, content]) => `\`\`\`${info}\n${content}\n\`\`\``)
    .join("\n\n");
}

function renderSimpleFile(path: string, content: string, language = "tsx") {
  return `\`\`\`${language}:${path}\n${content}\n\`\`\``;
}

function buildPlanningResponse(prompt: string) {
  const team = extractTeam(prompt);
  const frontend = team.find((agent) => /frontend|designer/i.test(agent.role));
  const backend = team.find((agent) => /backend/i.test(agent.role));
  const qa = team.find((agent) => /qa/i.test(agent.role));
  const fallback = team.find((agent) => !/senior-dev/i.test(agent.role));
  const delegations: Array<{ agentName: string; task: string }> = [];

  if (frontend) {
    delegations.push({
      agentName: frontend.name,
      task: "Implement the requested UI and create the main frontend files needed for this feature.",
    });
  }
  if (backend) {
    delegations.push({
      agentName: backend.name,
      task: "Implement the requested backend or data-layer files and validate the API shape.",
    });
  }
  if (qa) {
    delegations.push({
      agentName: qa.name,
      task: "Review the generated files, note risky paths, and prepare test coverage.",
    });
  }
  if (delegations.length === 0 && fallback) {
    delegations.push({
      agentName: fallback.name,
      task: "Implement the requested feature end to end with concrete file outputs.",
    });
  }

  return `Plan:
- Break the request into concrete frontend and backend deliverables
- Write the smallest set of files needed to demonstrate the feature
- Return artifacts that the orchestrator can stage for review

\`\`\`json
${JSON.stringify({ delegations }, null, 2)}
\`\`\``;
}

function buildReviewResponse(prompt: string) {
  const reviews = prompt
    .split("\n")
    .map((line) => line.match(/^- (.+) \((.+)\)$/))
    .filter(Boolean)
    .map((match) => ({
      agentName: match?.[1] ?? "",
      decision: /failed/i.test(prompt) ? "revise" : "approve",
      notes: /failed/i.test(prompt)
        ? "Tests or checks failed and need a follow-up revision."
        : "The session produced valid staged changes for review.",
    }))
    .filter((review) => review.agentName);

  return `\`\`\`json
${JSON.stringify({ reviews }, null, 2)}
\`\`\``;
}

function buildArtifactResponse(prompt: string) {
  const task = extractTask(prompt).toLowerCase();

  if (task.includes("priority") || prompt.toLowerCase().includes("priority feature")) {
    return [
      renderSimpleFile(
        "todo-app/frontend/src/components/TodoInput.tsx",
        `import { FormEvent, useState } from "react";
import type { TodoPriority } from "../types";

export function TodoInput({ onAdd }: { onAdd: (text: string, priority: TodoPriority) => void }) {
  const [text, setText] = useState("");
  const [priority, setPriority] = useState<TodoPriority>("medium");

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    onAdd(text.trim(), priority);
    setText("");
    setPriority("medium");
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:flex-row">
      <input value={text} onChange={(event) => setText(event.target.value)} className="flex-1 rounded-xl border border-slate-200 px-4 py-3" placeholder="Add a task" />
      <select value={priority} onChange={(event) => setPriority(event.target.value as TodoPriority)} className="rounded-xl border border-slate-200 px-3 py-3">
        <option value="low">Low</option>
        <option value="medium">Medium</option>
        <option value="high">High</option>
      </select>
      <button className="rounded-xl bg-slate-900 px-5 py-3 font-medium text-white">Add</button>
    </form>
  );
}`,
      ),
      renderSimpleFile(
        "todo-app/frontend/src/components/TodoItem.tsx",
        `import type { Todo } from "../types";

const priorityClass = {
  low: "bg-emerald-100 text-emerald-700",
  medium: "bg-amber-100 text-amber-700",
  high: "bg-rose-100 text-rose-700",
};

export function TodoItem({
  todo,
  onToggle,
  onDelete,
}: {
  todo: Todo;
  onToggle: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
      <label className="flex items-center gap-3">
        <input type="checkbox" checked={todo.completed} onChange={() => onToggle(todo.id)} />
        <span className={todo.completed ? "line-through text-slate-400" : "text-slate-800"}>{todo.text}</span>
        <span className={\`rounded-full px-2 py-1 text-xs font-medium \${priorityClass[todo.priority]}\`}>{todo.priority}</span>
      </label>
      <button onClick={() => onDelete(todo.id)} className="rounded-lg px-3 py-2 text-sm text-slate-500 hover:bg-slate-100">Delete</button>
    </div>
  );
}`,
      ),
      renderSimpleFile(
        "todo-app/frontend/src/types.ts",
        `export type TodoPriority = "low" | "medium" | "high";
export type TodoFilterValue = "all" | "active" | "completed";

export interface Todo {
  id: string;
  text: string;
  completed: boolean;
  priority: TodoPriority;
}`,
        "ts",
      ),
      renderSimpleFile(
        "todo-app/backend/src/routes/todos.ts",
        `import { Router } from "express";
import type { Todo } from "../types";

const router = Router();
const todos: Todo[] = [];

router.patch("/:id", (req, res) => {
  const todo = todos.find((item) => item.id === req.params.id);
  if (!todo) return res.status(404).json({ error: "Todo not found." });
  if (typeof req.body?.completed === "boolean") todo.completed = req.body.completed;
  if (req.body?.priority === "low" || req.body?.priority === "medium" || req.body?.priority === "high") {
    todo.priority = req.body.priority;
  }
  return res.json(todo);
});

export { router as todosRouter };
`,
        "ts",
      ),
    ].join("\n\n");
  }

  if (task.includes("todo-app/") || task.includes("frontend (react + typescript)") || prompt.includes("todo-app/")) {
    return renderTodoAppFiles();
  }

  if (task.includes("button.tsx") || task.includes("button component")) {
    return renderSimpleFile(
      "src/components/Button.tsx",
      `type ButtonProps = { label: string };

export function Button({ label }: ButtonProps) {
  return (
    <button className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-slate-700">
      {label}
    </button>
  );
}`,
    );
  }

  if (task.includes("counter component")) {
    return renderSimpleFile(
      "src/components/Counter.tsx",
      `import { useState } from "react";

export function Counter() {
  const [count, setCount] = useState(0);
  return (
    <div className="flex items-center gap-3">
      <button onClick={() => setCount((value) => value - 1)}>-</button>
      <span>{count}</span>
      <button onClick={() => setCount((value) => value + 1)}>+</button>
    </div>
  );
}`,
    );
  }

  if (task.includes("hello world react component")) {
    return renderSimpleFile(
      "src/components/HelloWorld.tsx",
      `export function HelloWorld() {
  return <div>Hello world</div>;
}`,
    );
  }

  if (task.includes("nonexistent-package-xyz-404")) {
    return renderSimpleFile(
      "src/BrokenComponent.tsx",
      `import { doesNotExist } from "nonexistent-package-xyz-404";

export function BrokenComponent() {
  return <div>{doesNotExist()}</div>;
}`,
    );
  }

  if (task.includes("todolist.tsx") || task.includes("todo app")) {
    return renderSimpleFile(
      "src/components/TodoList.tsx",
      `import { useState } from "react";

export function TodoList() {
  const [todos, setTodos] = useState<string[]>([]);
  const [value, setValue] = useState("");

  return (
    <div className="space-y-3">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!value.trim()) return;
          setTodos((current) => [...current, value.trim()]);
          setValue("");
        }}
      >
        <input value={value} onChange={(event) => setValue(event.target.value)} className="rounded border px-3 py-2" />
        <button className="rounded bg-slate-900 px-4 py-2 text-white">Add</button>
      </form>
      <ul className="space-y-2">
        {todos.map((todo) => (
          <li key={todo} className="rounded border px-3 py-2">{todo}</li>
        ))}
      </ul>
    </div>
  );
}`,
    );
  }

  return renderSimpleFile(
    "src/generated/TaskResult.ts",
    `export const result = ${JSON.stringify(task.slice(0, 120))};`,
    "ts",
  );
}

function buildGenericChatResponse(prompt: string) {
  if (/describe what a todo app is/i.test(prompt)) {
    return "A todo app lets users capture tasks, mark them complete, filter them by status, and usually manage them with a small CRUD workflow.";
  }

  const mathMatch = prompt.match(/what is (\d+)\s*\+\s*(\d+)/i);
  if (mathMatch) {
    return String(Number(mathMatch[1]) + Number(mathMatch[2]));
  }

  return "I analyzed the request and I am ready to continue with the next concrete implementation step.";
}

function buildResponse(prompt: string) {
  if (prompt.includes('"reviews"')) {
    return buildReviewResponse(prompt);
  }

  if (prompt.includes('"delegations"')) {
    return buildPlanningResponse(prompt);
  }

  if (prompt.includes("Your previous response did not contain any parseable file blocks.")) {
    return buildArtifactResponse(prompt);
  }

  if (prompt.includes("YOUR TASK:") || prompt.includes("You are working in a real codebase")) {
    return buildArtifactResponse(prompt);
  }

  return buildGenericChatResponse(prompt);
}

export class TestProvider implements ToolCallableProvider {
  name = "Deterministic Test Provider";
  id: string;

  constructor(private readonly apiKey: string, providerId = "test") {
    this.id = providerId;
  }

  async sendMessage(options: SendMessageOptions): Promise<string> {
    if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return buildResponse(latestUserPrompt(options.messages));
  }

  async *streamMessage(options: SendMessageOptions): AsyncGenerator<StreamChunk> {
    const content = await this.sendMessage(options);
    yield { type: "text", content };
    yield { type: "done", content: "" };
  }

  async sendMessageWithTools(
    options: SendMessageWithToolsOptions,
  ): Promise<ToolCallResponse> {
    return {
      text: await this.sendMessage(options),
      toolCalls: [],
      stopReason: "end_turn",
    };
  }

  getModels(): ModelInfo[] {
    return [
      {
        id: "test-model",
        name: "Deterministic Test Model",
        provider: this.id,
        maxTokens: 32768,
        supportsStreaming: false,
      },
    ];
  }

  async validateApiKey(): Promise<boolean> {
    return this.apiKey.trim().length > 0;
  }
}
