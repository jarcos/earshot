// Saved conversations, in chrome.storage.local (they survive browser restarts).
// An index with a short summary of each one, plus one key per conversation.

const INDEX = 'conversations';
const CURRENT = 'currentConversation';
const MAX_CONVERSATIONS = 100;
const key = (id) => `conv:${id}`;

export function newConversationId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

export async function listConversations() {
  const { [INDEX]: index = [] } = await chrome.storage.local.get(INDEX);
  return index.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function loadConversation(id) {
  if (!id) return null;
  const { [key(id)]: data } = await chrome.storage.local.get(key(id));
  return data || null;
}

// Writes are chained so two saves from this panel never interleave.
let queue = Promise.resolve();

export function saveConversation(conversation, summary) {
  queue = queue
    .then(async () => {
      let index = await listConversations();
      index = [
        { ...summary, id: conversation.id, updatedAt: Date.now() },
        ...index.filter((m) => m.id !== conversation.id),
      ];
      const dropped = index.slice(MAX_CONVERSATIONS);
      await chrome.storage.local.set({
        [INDEX]: index.slice(0, MAX_CONVERSATIONS),
        [key(conversation.id)]: conversation,
      });
      if (dropped.length) await chrome.storage.local.remove(dropped.map((m) => key(m.id)));
    })
    .catch((err) => console.warn('[Earshot] Could not save the conversation:', err));
  return queue;
}

export function deleteConversation(id) {
  queue = queue
    .then(async () => {
      const index = (await listConversations()).filter((m) => m.id !== id);
      await chrome.storage.local.set({ [INDEX]: index });
      await chrome.storage.local.remove(key(id));
    })
    .catch(() => {});
  return queue;
}

export async function getCurrentConversationId() {
  const { [CURRENT]: id = null } = await chrome.storage.local.get(CURRENT);
  return id;
}

export function setCurrentConversationId(id) {
  return chrome.storage.local.set({ [CURRENT]: id }).catch(() => {});
}
