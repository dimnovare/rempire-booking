"use server";

/**
 * «Сообщения»: the log's question, and one message opened from it. The
 * actions check the login themselves and copy their arguments by name; the
 * rights are asked in src/lib/admin/message-log.ts and message-detail.ts,
 * which are handed the login.
 */
import { cleanMessages, messageQuestion, type MessageQuery } from "@/lib/admin/message-filter";
import { messageDetail, type MessageDetail } from "@/lib/admin/message-detail";
import { listMessageLog, type MessageList } from "@/lib/admin/message-log";
import { requireAdmin } from "@/lib/auth/current";
import { query } from "@/lib/db";

/** One page of the log for this question. */
export async function listMessagesAction(q: MessageQuery): Promise<MessageList> {
  const { user, business } = await requireAdmin();
  return listMessageLog(query, business, cleanMessages(messageQuestion(q)), user);
}

/** One message, as the login may see it; null: none it may open (an unknown id, another barber's). */
export async function messageDetailAction(id: string): Promise<MessageDetail | null> {
  const { user, business } = await requireAdmin();
  return messageDetail(query, business, String(id ?? ""), user);
}
