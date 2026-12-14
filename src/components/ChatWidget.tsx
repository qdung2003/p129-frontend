import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { CHAT_MAX_CHARS, describeChatError, sendChatFeedback, sendChatMessage, type ChatTurn } from "../api/chat";
import { AppLink } from "../router";
import { useRole } from "../state/role";
import "./ChatWidget.css";

interface Message {
  id: number;
  role: "user" | "assistant";
  content: string;
  refused?: boolean;
  asOf?: string | null;
  isError?: boolean;
  requestId?: string;
  stale?: boolean;
  rating?: "up" | "down";
  link?: { path: string; label: string } | null;
}

const SUGGESTIONS_BQL = [
  "Số đo mới nhất của các căn hộ?",
  "Nhiệt độ cao nhất hôm qua ở căn hộ 2?",
  "Khói trung bình tuần này ở hành lang chung?",
];
const SUGGESTIONS_CU_DAN = [
  "Số đo mới nhất căn hộ của tôi?",
  "Nhiệt độ cao nhất hôm qua là bao nhiêu?",
  "Mực nước 7 ngày qua có thay đổi không?",
];

// "2026-12-10 09:00:00" (giờ Việt Nam) -> "09:00 10/12/2026"
function formatAsOf(value: string): string {
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/);
  return m ? `${m[4]}:${m[5]} ${m[3]}/${m[2]}/${m[1]}` : value;
}

export function ChatWidget() {
  const { isBql, apartment } = useRole();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const nextId = useRef(1);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, loading, open]);

  const send = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || loading) return;
      if (text.length > CHAT_MAX_CHARS) return;

      const history: ChatTurn[] = messages
        .filter((m) => !m.isError)
        .map((m) => ({ role: m.role, content: m.content }));

      setMessages((prev) => [...prev, { id: nextId.current++, role: "user", content: text }]);
      setInput("");
      setLoading(true);

      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const reply = await sendChatMessage(text, history, controller.signal);
        setMessages((prev) => [
          ...prev,
          {
            id: nextId.current++,
            role: "assistant",
            content: reply.answer,
            refused: reply.refused,
            asOf: reply.data_as_of,
            requestId: reply.request_id || undefined,
            stale: reply.stale,
            link: reply.link,
          },
        ]);
      } catch (error) {
        if (controller.signal.aborted) return;
        setMessages((prev) => [
          ...prev,
          { id: nextId.current++, role: "assistant", content: describeChatError(error), isError: true },
        ]);
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setLoading(false);
        inputRef.current?.focus();
      }
    },
    [loading, messages],
  );

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send(input);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send(input);
    }
    if (event.key === "Escape") setOpen(false);
  };

  const rate = (id: number, requestId: string, rating: "up" | "down") => {
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, rating } : m)));
    void sendChatFeedback(requestId, rating);
  };

  const clear = () => {
    abortRef.current?.abort();
    setMessages([]);
    setLoading(false);
  };

  const suggestions = isBql ? SUGGESTIONS_BQL : SUGGESTIONS_CU_DAN;
  const who = isBql ? "BQL · mọi vị trí" : `Cư dân · căn hộ ${apartment}`;

  return (
    <div className="chat">
      {open ? (
        <section className="chat__panel" role="dialog" aria-label="Trợ lý AI SentinelIoT">
          <header className="chat__head">
            <div>
              <strong>Trợ lý AI SentinelIoT</strong>
              <small>{who}</small>
            </div>
            <div className="chat__head-actions">
              <button type="button" className="chat__icon-btn" onClick={clear} disabled={messages.length === 0} title="Xoá cuộc trò chuyện">
                Xoá
              </button>
              <button type="button" className="chat__icon-btn" onClick={() => setOpen(false)} aria-label="Đóng khung chat">
                ✕
              </button>
            </div>
          </header>

          <div className="chat__list" ref={listRef} role="log" aria-live="polite">
            <div className="chat__msg chat__msg--bot">
              <p>
                Xin chào! Tôi trả lời về số liệu cảm biến (nhiệt độ, khói, gas, mực nước), hiện tại và lịch sử.
              </p>
              <p className="chat__note">
                Số đo mới nhất có thể bị trễ; kiểm tra thời điểm đo và theo dõi Tổng quan khi cần trạng thái trực tiếp.
              </p>
              <p className="chat__note">
                Đây là trợ lý AI, có thể trả lời sai và không thay thế chuông báo động.{" "}
                {isBql
                  ? "Nếu nghi ngờ nguy hiểm, hãy sơ tán người, gọi 114 và xử lý theo quy trình của BQL."
                  : "Nếu nghi ngờ nguy hiểm, hãy rời khỏi khu vực, gọi 114 và báo BQL."}
              </p>
            </div>

            {messages.length === 0 ? (
              <div className="chat__suggest">
                {suggestions.map((s) => (
                  <button key={s} type="button" className="chat__chip" onClick={() => void send(s)} disabled={loading}>
                    {s}
                  </button>
                ))}
              </div>
            ) : null}

            {messages.map((m) => (
              <div
                key={m.id}
                className={
                  m.role === "user"
                    ? "chat__msg chat__msg--user"
                    : `chat__msg chat__msg--bot${m.isError ? " chat__msg--error" : ""}${m.refused ? " chat__msg--refused" : ""}`
                }
              >
                <p>{m.content}</p>
                {m.asOf ? (
                  <small className={`chat__asof${m.stale ? " chat__asof--stale" : ""}`}>
                    Dữ liệu mới nhất đến {formatAsOf(m.asOf)}
                    {m.stale ? " · có thể đã cũ" : ""}
                  </small>
                ) : null}
                {m.link ? (
                  <AppLink href={m.link.path} className="btn btn--secondary btn--sm chat__link" onClick={() => setOpen(false)}>
                    {m.link.label}
                  </AppLink>
                ) : null}
                {m.role === "assistant" && m.requestId && !m.isError ? (
                  <div className="chat__rate" role="group" aria-label="Đánh giá câu trả lời">
                    {m.rating ? (
                      <small>Cảm ơn bạn đã đánh giá.</small>
                    ) : (
                      <>
                        <button type="button" className="chat__rate-btn" aria-label="Câu trả lời hữu ích" onClick={() => rate(m.id, m.requestId!, "up")}>
                          👍
                        </button>
                        <button type="button" className="chat__rate-btn" aria-label="Câu trả lời sai hoặc chưa tốt" onClick={() => rate(m.id, m.requestId!, "down")}>
                          👎
                        </button>
                      </>
                    )}
                  </div>
                ) : null}
              </div>
            ))}

            {loading ? (
              <div className="chat__msg chat__msg--bot chat__typing" aria-label="Đang trả lời">
                <span /> <span /> <span />
              </div>
            ) : null}
          </div>

          <form className="chat__form" onSubmit={onSubmit}>
            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value.slice(0, CHAT_MAX_CHARS))}
              onKeyDown={onKeyDown}
              rows={1}
              maxLength={CHAT_MAX_CHARS}
              placeholder="Hỏi về số liệu cảm biến…"
              aria-label="Nội dung câu hỏi"
              disabled={loading}
            />
            <button type="submit" className="btn btn--primary btn--sm" disabled={loading || input.trim() === ""}>
              Gửi
            </button>
          </form>
        </section>
      ) : null}

      <button
        type="button"
        className="chat__fab"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={open ? "Đóng trợ lý" : "Mở trợ lý hỏi đáp số liệu"}
      >
        {open ? "✕" : "💬"}
      </button>
    </div>
  );
}
