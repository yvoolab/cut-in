/** Pack schema and built-in sample packs (C1). Content is data; swap freely. */

export interface Fact { q: string; a: string }
/** `answer` (C12): optional short model answer, read after the question in interview study / Radio. */
export interface Segment { text: string; facts?: Fact[]; answer?: string }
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
      {
        text: "What is RAG, and why would you use it?",
        answer: "RAG, or Retrieval-Augmented Generation, first retrieves relevant information from an external knowledge source, then gives it to the model to generate the answer. It reduces hallucinations, improves accuracy, and keeps answers aligned with company knowledge. In one line: retrieve first, then generate.",
      },
      {
        text: "When is fine-tuning worth it, and when is it not?",
        answer: "Fine-tuning is worth it when you need consistent behavior that prompting alone cannot reliably achieve, such as a fixed style, a fixed output format, or stable results on a specialized task at scale. It is not worth it when the real problem is missing knowledge, where RAG is the better choice, or when prompt engineering already gives acceptable results at lower cost. In one line: fine-tuning solves behavior consistency, not access to external knowledge.",
      },
      {
        text: "What can prompt engineering do, and where are its limits?",
        answer: "Prompt engineering guides the model to understand the task, follow a required format, control tone, and improve output quality without changing the model itself. It is the first method to try because it is fast, flexible, and cheap. Its limits: it adds no new knowledge, and it cannot guarantee stable behavior across all inputs. For missing knowledge use RAG; for long-term consistency consider fine-tuning.",
      },
      {
        text: "What is the difference between an agent and a workflow?",
        answer: "A workflow is a predefined sequence of steps. An agent decides its own steps as it goes. In one line: in a workflow the path is fixed in advance; with an agent the path is decided dynamically.",
      },
      {
        text: "What causes hallucinations, and how do you reduce them?",
        answer: "Hallucinations happen when the model produces a plausible answer without reliable evidence behind it. The key is to design the system so that it does not answer when reliable evidence is missing: ground answers in verifiable external information, use threshold checks, refusal and fallback strategies, and keep improving through evaluation and monitoring.",
      },
      {
        text: "How do you evaluate an AI application?",
        answer: "Evaluating an AI application is not only about model accuracy. You assess both technical performance and business impact. A complete evaluation includes offline evaluation before release and online evaluation in production.",
      },
      {
        text: "How do you balance latency, cost, and quality?",
        answer: "Latency, cost, and quality usually cannot all be optimized at the same time, so you make trade-offs. The key is to find the right balance for the business scenario.",
      },
      {
        text: "What are embeddings, and how does vector retrieval work?",
        answer: "Embeddings are numerical vectors that capture the meaning of text. Vector retrieval finds relevant content by measuring the similarity between the query vector and the stored vectors.",
      },
      {
        text: "When should you not use an LLM?",
        answer: "Not every problem fits an LLM. Do not use one when you do not need generation, when you need strict determinism, or when the risk is high and governance is weak.",
      },
      {
        text: "What enterprise constraints must an AI system work under?",
        answer: "In an enterprise, an AI system must work under constraints on permissions, observability, data security, and compliance. In practice that means access control such as single sign-on and role-based access, plus logs, metrics, tracing, and alerting.",
      },
      {
        text: "Which tools must an AI engineer master, and which is it enough to know?",
        answer: "An AI engineer does not need to master every tool. Be strong in a few core tools, understand the full system, and know how to adapt across stacks.",
      },
      {
        text: "What does a platform like Databricks, Azure ML, SageMaker, or Vertex AI actually do?",
        answer: "Platforms like Databricks, Azure ML, SageMaker, and Vertex AI are engineering platforms that move machine learning and AI applications from development to production. They cover data processing, experiment management, model training, deployment, inference, and part of monitoring and governance.",
      },
      {
        text: "How do you put a model into production, serve it through an API, and run batch and online inference?",
        answer: "Deploying a model means turning a trained model into a service that other systems can call, usually through an API. Online inference is for users who need an immediate result. Batch inference is for large-scale processing that does not need an immediate return.",
      },
      {
        text: "How do vector databases, reranking, and fallback fit together?",
        answer: "Documents are stored in a vector database. The question is turned into an embedding and used to retrieve candidate passages. A reranking step then improves the order of the results. If the results are still not reliable enough, the system falls back: keyword search, asking for more context, refusing to answer, or escalating to a human.",
      },
    ],
  },
];
