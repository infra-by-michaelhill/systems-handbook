export type PageType = "handbook" | "playbook" | "reference" | "lab";
export type Tier = "core" | "advanced" | "appendix";
export type Difficulty = 1 | 2 | 3;
export type ReviewScore = 1 | 2 | 3 | 4 | 5;
export type StudyMode = "questions" | "scenarios";
export type PathId =
  | "core-systems-path"
  | "site-reliability-engineering"
  | "ai-infrastructure-engineering"
  | "hpc-systems-engineering";
export type ScenarioMode = "analysis" | "command-first";
export type QuestionPracticeMode = "recall" | "command-first";
export type ItemType = "question" | "followup";
export type MasteryLevel = "new" | "learning" | "familiar" | "mastered";
export type SmartMode =
  | "review-due"
  | "quick-drill"
  | "fresh-start"
  | "deep-dive"
  | "core-path"
  | "current-specialization";

export interface ContentManifest {
  generatedAt: string;
  topics: TopicMeta[];
  totalPages: number;
}

export interface TopicMeta {
  slug: string;
  name: string;
  description: string;
  pages: PageMeta[];
}

export interface PageMeta {
  id: string;
  path: string;
  title: string;
  type: PageType;
  tier: Tier;
  disciplines: string[];
  timeToRead: string;
  prereqs: string[];
  keyQuestions: string[];
  sections: string[];
  hasLab: boolean;
  hasQuestions: boolean;
  hasScenarios: boolean;
  hasLesson: boolean;
  hasAudio: boolean;
  hasHandbookDocument: boolean;
}

export interface HandbookSection {
  id: string;
  title: string;
  level: number;
}

export interface HandbookDocument {
  id: string;
  topic: string;
  pageId: string;
  pagePath: string;
  title: string;
  type: PageType;
  tier: Tier;
  disciplines: string[];
  timeToRead: string;
  prereqs: string[];
  keyQuestions: string[];
  rawMarkdown: string;
  sections: HandbookSection[];
}

export interface AppConfig {
  tutorEnabled: boolean;
}

export type TutorContextKind =
  | "handbook-page"
  | "question-answer"
  | "scenario-answer";

export interface TutorBaseContext {
  kind: TutorContextKind;
  pageId: string;
  pagePath: string;
  pageTitle: string;
  topic: string;
  rawMarkdown: string;
}

export interface TutorHandbookPageContext extends TutorBaseContext {
  kind: "handbook-page";
  tier: Tier;
  disciplines: string[];
  keyQuestions: string[];
}

export interface TutorQuestionAnswerContext extends TutorBaseContext {
  kind: "question-answer";
  questionId: string;
  question: string;
  canonicalAnswer: string;
  answerChecklist?: string[];
  relatedPages: string[];
}

export interface TutorScenarioAnswerContext extends TutorBaseContext {
  kind: "scenario-answer";
  scenarioId: string;
  scenarioTitle: string;
  scenarioContext: string;
  followUpId: string;
  followUpQuestion: string;
  canonicalAnswer: string;
  answerChecklist?: string[];
  expectedSignals?: string[];
  relatedPages: string[];
}

export type TutorContext =
  | TutorHandbookPageContext
  | TutorQuestionAnswerContext
  | TutorScenarioAnswerContext;

export interface TutorRequestMessage {
  role: "user" | "assistant";
  content: string;
}

export interface TutorMessage extends TutorRequestMessage {
  id: string;
  createdAt: string;
}

export interface TutorRequest {
  context: TutorContext;
  messages: TutorRequestMessage[];
}

export interface TutorResponse {
  message: TutorRequestMessage;
}

export interface TutorErrorResponse {
  error: string;
}

export interface TutorStreamChunk {
  type: "delta" | "done" | "error";
  content?: string;
  error?: string;
}

export interface QuestionBank {
  topic: string;
  generatedAt: string;
  questions: Question[];
}

export interface Question {
  id: string;
  topic: string;
  pageId: string;
  pagePath: string;
  pageTitle: string;
  question: string;
  answer: string;
  tier: Exclude<Tier, "appendix">;
  disciplines: string[];
  tags: string[];
  difficulty: Difficulty;
  relatedPages: string[];
  sourceSections: string[];
  answerChecklist?: string[];
  draft?: boolean;
  practiceMode?: QuestionPracticeMode;
}

export interface ScenarioBank {
  topic: string;
  generatedAt: string;
  scenarios: Scenario[];
}

export interface Scenario {
  id: string;
  topic: string;
  title: string;
  context: string;
  relatedPages: string[];
  disciplines: string[];
  tags: string[];
  difficulty: Difficulty;
  mode: ScenarioMode;
  followUps: FollowUp[];
  draft?: boolean;
}

export interface FollowUp {
  id: string;
  question: string;
  answer: string;
  hint?: string;
  answerChecklist?: string[];
  expectedSignals?: string[];
}

export interface LessonScript {
  id: string;
  topic: string;
  pageId: string;
  pagePath: string;
  title: string;
  estimatedDuration: string;
  script: string;
  sections: ScriptSection[];
  draft?: boolean;
}

export interface ScriptSection {
  title: string;
  text: string;
  startPercent: number;
}

export interface ProgressStore {
  version: number;
  items: Record<string, ItemProgress>;
  lessonProgress: Record<string, LessonProgress>;
  preferences: UserPreferences;
}

export interface UserPreferences {
  currentPath: PathId;
}

export interface ItemProgress {
  id: string;
  type: ItemType;
  topicSlug: string;
  pageId: string;
  easeFactor: number;
  interval: number;
  repetitions: number;
  nextReview: string;
  lastReview?: string;
  history: ReviewEntry[];
}

export interface ReviewEntry {
  date: string;
  score: ReviewScore;
  draftAnswer?: string;
}

export interface LessonProgress {
  lessonId: string;
  completed: boolean;
  lastPosition: number;
  lastPlayed?: string;
  playCount: number;
}

export interface StudyPath {
  id: PathId;
  title: string;
  pagePaths: string[];
}

export interface PracticeFilters {
  mode: StudyMode;
  topic?: string;
  pageId?: string;
  path?: PathId;
  smartMode?: SmartMode;
  includeDrafts?: boolean;
}

export interface PracticeItemBase {
  id: string;
  kind: ItemType;
  topic: string;
  pageId: string;
  pagePath: string;
  pageTitle: string;
  tier: Tier;
  disciplines: string[];
  tags: string[];
  difficulty: Difficulty;
  draft?: boolean;
}

export interface PracticeQuestionItem extends PracticeItemBase {
  kind: "question";
  prompt: string;
  answer: string;
  answerChecklist?: string[];
  sourceSections: string[];
  relatedPages: string[];
  practiceMode: QuestionPracticeMode;
}

export interface PracticeFollowUpItem extends PracticeItemBase {
  kind: "followup";
  scenarioId: string;
  scenarioTitle: string;
  scenarioContext: string;
  scenarioMode: ScenarioMode;
  followUpIndex: number;
  followUpTotal: number;
  prompt: string;
  answer: string;
  answerChecklist?: string[];
  expectedSignals?: string[];
  hint?: string;
  relatedPages: string[];
}

export type PracticeItem = PracticeQuestionItem | PracticeFollowUpItem;

export interface ReviewQueueStats {
  total: number;
  due: number;
  newItems: number;
}

export interface ProgressStats {
  totalReviewed: number;
  dueToday: number;
  averageScore: number;
  streak: number;
  topicScores: Record<string, number>;
}
