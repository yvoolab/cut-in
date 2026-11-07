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
    id: "behavioural",
    title: "Interview: behavioural questions",
    mode: "interview",
    segments: [
      { text: "Tell me about a time you had to meet a tight deadline." },
      { text: "Describe a conflict with a colleague and how you resolved it." },
      { text: "Tell me about a mistake you made and what you learned from it." },
      { text: "Give an example of a goal you set and how you reached it." },
      { text: "Why do you want this role?" },
    ],
  },
];
