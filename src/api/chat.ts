import { API_BASE, ApiError } from "./client";

// Gọi chatbot: POST /api/v1/assistant/chat. Vai trò và căn hộ do backend lấy từ token phiên,
// frontend KHÔNG gửi (và không thể tự khai) quyền của mình.

const SESSION_KEY = "sentineliot_session";

export const CHAT_MAX_CHARS = 500;
export const CHAT_HISTORY_TURNS = 6;

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ChatReply {
  answer: string;
  refused: boolean;
  // Bản ghi mới nhất (giờ Việt Nam, "YYYY-MM-DD HH:MM:SS") mà câu trả lời dựa vào.
  data_as_of: string | null;
  // Mã lượt hỏi (16 hex), dùng để gửi phản hồi 👍/👎.
  request_id: string;
  // true nếu backend đã tự thêm cảnh báo "bản ghi mới nhất đã cũ".
  stale: boolean;
  // Nút mở trang xem tiếp (vd BQL hỏi về sự cố -> "Mở Lịch sử sự cố"); null nếu không có.
  link: { path: string; label: string } | null;
}

function authHeaders(): Record<string, string> {
  try {
    const token = localStorage.getItem(SESSION_KEY);
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

export async function sendChatMessage(
  message: string,
  history: ChatTurn[],
  signal?: AbortSignal,
): Promise<ChatReply> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/assistant/chat`, {
      method: "POST",
      cache: "no-store",
      signal,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        ...authHeaders(),
      },
      body: JSON.stringify({ message, history: history.slice(-CHAT_HISTORY_TURNS * 2) }),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(0, "Không kết nối được backend.", error, "backend");
  }

  if (response.status === 401) {
    // Phiên hết hạn: xoá phiên để App quay về trang đăng nhập (giống api/client.ts).
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch {
      // bỏ qua: sự kiện bên dưới vẫn báo cho App
    }
    window.dispatchEvent(new Event("sentineliot-auth-change"));
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const detail =
      body && typeof body === "object" && "detail" in body
        ? String((body as { detail?: unknown }).detail)
        : undefined;
    throw new ApiError(response.status, `Backend trả HTTP ${response.status}.`, detail, "backend");
  }

  const reply = body as Partial<ChatReply> | null;
  if (!reply || typeof reply.answer !== "string") {
    throw new ApiError(502, "API trả về nội dung sai định dạng.");
  }
  return {
    answer: reply.answer,
    refused: reply.refused === true,
    data_as_of: typeof reply.data_as_of === "string" ? reply.data_as_of : null,
    request_id: typeof reply.request_id === "string" ? reply.request_id : "",
    stale: reply.stale === true,
    link:
      reply.link && typeof reply.link.path === "string" && reply.link.path.startsWith("/") && typeof reply.link.label === "string"
        ? { path: reply.link.path, label: reply.link.label }
        : null,
  };
}

// Gửi đánh giá 👍/👎 cho một câu trả lời. Lỗi được bỏ qua êm: phản hồi không được làm gián đoạn cuộc trò chuyện.
export async function sendChatFeedback(requestId: string, rating: "up" | "down"): Promise<boolean> {
  try {
    const response = await fetch(`${API_BASE}/assistant/feedback`, {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ request_id: requestId, rating }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export function describeChatError(error: unknown): string {
  if (!(error instanceof ApiError)) return "Có lỗi xảy ra. Bạn thử lại nhé.";
  switch (error.status) {
    case 0:
      return "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.";
    case 401:
      return "Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.";
    case 422:
      return `Tin nhắn không hợp lệ (tối đa ${CHAT_MAX_CHARS} ký tự).`;
    case 429:
      return error.detail === "chatbot_daily_limit"
        ? "Bạn đã dùng hết số lượt hỏi trong hôm nay. Vui lòng quay lại vào ngày mai."
        : "Bạn hỏi hơi nhanh. Đợi một chút rồi hỏi tiếp nhé.";
    case 503:
      return "Chatbot chưa sẵn sàng. Vui lòng liên hệ BQL.";
    default:
      return "Chatbot tạm thời gặp lỗi. Bạn thử lại sau nhé.";
  }
}
