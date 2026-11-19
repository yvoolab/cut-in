/** Pack schema and built-in sample packs (C1). Content is data; swap freely. */

export interface Fact { q: string; a: string }
export interface Segment { text: string; facts?: Fact[] }
export interface Pack {
  id: string;
  title: string;
  mode: "revise" | "interview";
  segments: Segment[];
}

export const SAMPLE_PACKS: Pack[] = [
  {
    id: "http-status",
    title: "Revise: HTTP status codes",
    mode: "revise",
    segments: [
      {
        text: "HTTP status codes are grouped by their first digit. Two hundreds mean success, four hundreds mean the client made a mistake, five hundreds mean the server failed.",
        facts: [{ q: "What does a status code starting with 5 mean?", a: "the server failed" }],
      },
      {
        text: "Status 404 means Not Found: the server has nothing at that address.",
        facts: [{ q: "What does status 404 mean?", a: "not found" }],
      },
      {
        text: "Status 401 means Unauthorized: you must log in first. Status 403 means Forbidden: you are logged in but not allowed.",
        facts: [
          { q: "What does status 401 mean?", a: "unauthorized, you must log in" },
          { q: "What does status 403 mean?", a: "forbidden, logged in but not allowed" },
        ],
      },
      {
        text: "Status 429 means Too Many Requests: slow down and retry later.",
        facts: [{ q: "What does status 429 mean?", a: "too many requests" }],
      },
    ],
  },
  {
    id: "ai-engineer",
    title: "Interview: AI engineer",
    mode: "interview",
    segments: [
      { text: "What is RAG, and why would you use it?" },
      { text: "When is fine-tuning worth it, and when is it not?" },
      { text: "What can prompt engineering do, and where are its limits?" },
      { text: "What is the difference between an agent and a workflow?" },
      { text: "What causes hallucinations, and how do you reduce them?" },
      { text: "How do you evaluate an AI application?" },
      { text: "How do you balance latency, cost, and quality?" },
      { text: "What are embeddings, and how does vector retrieval work?" },
      { text: "When should you not use an LLM?" },
      { text: "What enterprise constraints must an AI system work under?" },
      { text: "Which tools must an AI engineer master, and which is it enough to know?" },
      { text: "What does a platform like Databricks, Azure ML, SageMaker, or Vertex AI actually do?" },
      { text: "How do you put a model into production, serve it through an API, and run batch and online inference?" },
      { text: "How do vector databases, reranking, and fallback fit together?" },
    ],
  },
];
