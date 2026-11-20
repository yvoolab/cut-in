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
        answer: "Definition: RAG, or Retrieval-Augmented Generation, is a method that first retrieves relevant information from an external knowledge source and then provides that information to a large language model to generate an answer. Role: It reduces hallucinations, improves accuracy, and makes answers more aligned with company knowledge. One-line memory: Retrieve first, then generate.",
      },
      {
        text: "When is fine-tuning worth it, and when is it not?",
        answer: "Definition: Fine-tuning means continuing to train a base model on task-specific data so that it learns to produce a more stable and consistent behavior. Role: It becomes valuable when you need the model to produce the same style, the same format, or stable results on a specialized task over time and at scale. Model answer: Fine-tuning is worth it when you need consistent behavior that prompting alone cannot reliably achieve, such as domain-specific style, structured output patterns, or specialized task performance at scale. It is usually not worth it when the main problem is missing knowledge, because in that case RAG is often a better choice. It may also be unnecessary if prompt engineering already gives acceptable results at lower cost and with more flexibility. One-line memory: Fine-tuning solves behavior consistency, not external knowledge access.",
      },
      {
        text: "What can prompt engineering do, and where are its limits?",
        answer: "Definition: Prompt engineering helps guide a model to understand the task more clearly, follow a required format, control tone, and improve output quality without changing the model itself. Role: It is often the first method to try because it is fast, flexible, and relatively low cost. Suggested answer: Prompt engineering helps guide a model to understand the task more clearly, follow a required format, control tone, and improve output quality without changing the model itself. It is often the first method to try because it is fast, flexible, and relatively low cost. Its limits are that it does not actually add new knowledge to the model, and it cannot always guarantee stable behavior across all inputs. If the main problem is missing knowledge, RAG is usually a better choice. If the main problem is long-term consistency, fine-tuning may be more suitable. One-line memory: Prompt engineering improves how you guide the model, but it does not add knowledge or guarantee long-term stability.",
      },
      {
        text: "What is the difference between an agent and a workflow?",
        answer: "Definition: A workflow is usually a predefined sequence of steps. An agent emphasizes autonomous decision-making. One-line memory: Workflow means the path is predefined; agent means the path is decided dynamically.",
      },
      {
        text: "What causes hallucinations, and how do you reduce them?",
        answer: "Definition: The key to handling hallucinations is designing the system so that it does not answer when reliable evidence is missing. One-line memory: Answer when there is evidence; do not force an answer when there is none. A common approach is to ground answers in verifiable external information, use threshold checks, refusal behavior, and fallback strategies, and continuously improve through evaluation and monitoring.",
      },
      {
        text: "How do you evaluate an AI application?",
        answer: "Evaluating an AI application is not only about whether the model is accurate. You also need to assess both technical performance and business impact. A complete evaluation usually includes both offline and online evaluation.",
      },
      {
        text: "How do you balance latency, cost, and quality?",
        answer: "In AI applications, latency, cost, and quality usually cannot all be optimized at the same time, so trade-offs are necessary. The key is to find the right balance for the business scenario.",
      },
      {
        text: "What are embeddings, and how does vector retrieval work?",
        answer: "Definition: Embeddings are numerical vector representations that capture semantic meaning. Vector retrieval finds relevant content based on similarity between those vectors.",
      },
      {
        text: "When should you not use an LLM?",
        answer: "Definition: Not every problem is a good fit for an LLM. One-line memory: Do not use an LLM when you do not need generation, when you need strict determinism, or when risk is high and governance is weak.",
      },
      {
        text: "What enterprise constraints must an AI system work under?",
        answer: "Definition: In enterprise settings, AI systems must operate under constraints related to permissions, observability, data security, and compliance. Tool-anchored version: permission control: SSO, OAuth, RBAC, ABAC. logs: ELK, OpenSearch, Splunk. metrics: Prometheus, Grafana, Datadog, CloudWatch. tracing: OpenTelemetry, Jaeger, Tempo, Datadog APM. alerting: PagerDuty, Opsgenie, Slack, Teams. AI / ML platforms: Databricks, Azure ML, SageMaker, Vertex AI.",
      },
      {
        text: "Which tools must an AI engineer master, and which is it enough to know?",
        answer: "An AI engineer does not need to master every tool, but should be strong in a few core tools, understand the full system, and know how to adapt across stacks.",
      },
      {
        text: "What does a platform like Databricks, Azure ML, SageMaker, or Vertex AI actually do?",
        answer: "Platforms like Databricks, Azure ML, SageMaker, and Vertex AI are engineering platforms that help teams move machine learning or AI applications from development to production. They usually cover data processing, experiment management, model training, deployment, inference, and parts of monitoring and governance.",
      },
      {
        text: "How do you put a model into production, serve it through an API, and run batch and online inference?",
        answer: "Deploying a model usually means turning a trained model into a service that other systems can call. A common way to do that is to expose it through an API, so that frontend applications, backend services, or other systems can send requests and receive predictions or generated outputs. Online inference is used when users need immediate results, while batch inference is used for large-scale processing that does not require immediate return.",
      },
      {
        text: "How do vector databases, reranking, and fallback fit together?",
        answer: "A typical retrieval pipeline works like this: documents are first stored in a vector database, and when a user asks a question, the query is also converted into an embedding. The system then uses that query vector to retrieve candidate passages. Many systems then add a reranking step to improve the order of results. If the results are still not reliable enough, the system triggers fallback, such as keyword search, asking for more context, refusing to answer, or escalating to a human.",
      },
    ],
  },
];
