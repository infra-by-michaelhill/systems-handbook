import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Nav } from "./components/Nav";
import { HomePage } from "./routes/HomePage";
import { HandbookIndexPage } from "./routes/HandbookIndexPage";
import { HandbookPage } from "./routes/HandbookPage";
import { LessonPage } from "./routes/LessonPage";
import { LessonsPage } from "./routes/LessonsPage";
import { PracticePage } from "./routes/PracticePage";
import { ProgressPage } from "./routes/ProgressPage";

export default function App() {
  return (
    <BrowserRouter>
      <div className="min-h-screen bg-slate-950 text-slate-100">
        <main className="mx-auto min-h-screen max-w-6xl px-4 pb-24 pt-6">
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/handbook" element={<HandbookIndexPage />} />
            <Route path="/handbook/:topicSlug/:pageSlug" element={<HandbookPage />} />
            <Route path="/practice" element={<PracticePage />} />
            <Route path="/lessons" element={<LessonsPage />} />
            <Route path="/lessons/:lessonId" element={<LessonPage />} />
            <Route path="/progress" element={<ProgressPage />} />
            <Route path="*" element={<Navigate replace to="/" />} />
          </Routes>
        </main>
        <Nav />
      </div>
    </BrowserRouter>
  );
}
