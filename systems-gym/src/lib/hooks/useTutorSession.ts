import { useEffect, useMemo, useState } from "react";
import { isTutorEnabled } from "../config";
import { createTutorMessage, getTutorContextKey, toTutorRequestMessages } from "../tutor";
import type {
  TutorContext,
  TutorErrorResponse,
  TutorMessage,
  TutorResponse,
  TutorStreamChunk,
} from "../types";

export function useTutorSession(context: TutorContext | null) {
  const [messages, setMessages] = useState<TutorMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const enabled = isTutorEnabled();
  const contextKey = useMemo(() => getTutorContextKey(context), [context]);

  useEffect(() => {
    setMessages([]);
    setError(null);
    setLoading(false);
  }, [contextKey]);

  async function sendMessage(content: string) {
    const trimmed = content.trim();
    if (!enabled || !context || !trimmed || loading) {
      return;
    }

    const previousMessages = messages;
    const nextUserMessage = createTutorMessage("user", trimmed);
    const nextMessages = [...previousMessages, nextUserMessage];
    setMessages(nextMessages);
    setLoading(true);
    setError(null);

    try {
      const response = await fetch("/api/tutor", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          context,
          messages: toTutorRequestMessages(nextMessages),
        }),
      });

      if (!response.ok) {
        let errorMessage = `Tutor request failed with status ${response.status}`;
        const text = await response.text();

        if (text) {
          try {
            const payload = JSON.parse(text) as TutorErrorResponse;
            if (payload.error) {
              errorMessage = payload.error;
            } else {
              errorMessage = text;
            }
          } catch {
            errorMessage = text;
          }
        }

        throw new Error(errorMessage);
      }

      const contentType = response.headers.get("content-type") ?? "";

      if (contentType.includes("text/event-stream") && response.body) {
        const assistantMessage = createTutorMessage("assistant", "");
        setMessages((current) => [...current, assistantMessage]);

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let streamedContent = "";

        function applyChunk(chunk: TutorStreamChunk) {
          if (chunk.type === "delta" && chunk.content) {
            streamedContent += chunk.content;
            setMessages((current) =>
              current.map((message) =>
                message.id === assistantMessage.id
                  ? { ...message, content: streamedContent }
                  : message,
              ),
            );
            return;
          }

          if (chunk.type === "error") {
            throw new Error(chunk.error || "Tutor request failed.");
          }
        }

        while (true) {
          const { value, done } = await reader.read();
          if (done) {
            break;
          }

          buffer += decoder.decode(value, { stream: true });
          const events = buffer.split("\n\n");
          buffer = events.pop() ?? "";

          for (const event of events) {
            const dataLines = event
              .split("\n")
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).trim());

            if (dataLines.length === 0) {
              continue;
            }

            const payload = dataLines.join("\n");
            if (payload === "[DONE]") {
              continue;
            }

            applyChunk(JSON.parse(payload) as TutorStreamChunk);
          }
        }

        return;
      }

      const payload = (await response.json()) as TutorResponse;
      setMessages((current) => [...current, createTutorMessage("assistant", payload.message.content)]);
    } catch (caught) {
      setMessages(previousMessages);
      setError(caught instanceof Error ? caught.message : "Tutor request failed.");
    } finally {
      setLoading(false);
    }
  }

  function reset() {
    setMessages([]);
    setError(null);
    setLoading(false);
  }

  return {
    enabled,
    messages,
    loading,
    error,
    sendMessage,
    reset,
  };
}
