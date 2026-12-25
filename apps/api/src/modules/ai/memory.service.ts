export type ExtractedConversationEntities = {
  name: string | null;
  amount: string | null;
  orderId: string | null;
  hasPendingOrder: boolean;
  hasReportedPayment: boolean;
};

export function extractConversationEntities(
  history: Array<{ senderType?: string; content: string }>,
  currentMessage?: string
): ExtractedConversationEntities {
  const allMessages = [...history];
  if (currentMessage) {
    allMessages.push({ senderType: 'CUSTOMER', content: currentMessage });
  }

  // Filter to only customer/user messages so assistant responses don't pollute entity memory
  const customerMessages = allMessages.filter(
    (m) => !m.senderType || m.senderType === 'CUSTOMER' || m.senderType === 'user'
  );

  const text = customerMessages.map((m) => m.content).join('\n');
  const lower = text.toLowerCase();

  // Name extraction (e.g. "I am Rahul", "My name is Rahul", "iam rahul")
  const nameMatch = text.match(/\b(?:i am|my name is|call me|iam)\s+([A-Za-z]{2,30})\b/i);

  // Amount extraction (e.g. "I paid 250000", "₹2,500", "$50", "paid 2500")
  const amountMatch = text.match(/(?:paid|payment|charged|amount)\s*(?:of\s*)?(?:₹|rs\.?|inr|\$)?\s*([0-9,]+(?:\.[0-9]{1,2})?)/i)
    || text.match(/(?:₹|rs\.?|inr|\$)\s*([0-9,]+(?:\.[0-9]{1,2})?)/i);

  // Order ID extraction (e.g. "ORD12345", "ORD-99214", "order ID ORD-9988", "#12345")
  const orderMatch = text.match(/\b(ORD[-_0-9A-Za-z]{3,20})\b/i)
    || text.match(/(?:order\s*(?:id|number|#)?\s*(?:is|:|\s)\s*)([A-Za-z0-9\-_]{4,20})\b/i);

  const rawOrderId = orderMatch ? (orderMatch[1] || orderMatch[0]).trim().toUpperCase() : null;
  const orderId = rawOrderId && !['ORDER', 'ORDER-MANAGEMENT', 'ORDERS', 'ORDERING'].includes(rawOrderId)
    ? rawOrderId
    : null;

  const hasPendingOrder = /\b(pending\s+order|order\s+(?:is\s+)?(?:still\s+)?pending|delayed\s+order|placed\s+an\s+order)\b/i.test(lower);
  const hasReportedPayment = /\b(paid|payment\s+deducted|payment\s+has\s+already\s+been\s+deducted|charged|already\s+paid)\b/i.test(lower);

  return {
    name: nameMatch ? nameMatch[1] : null,
    amount: amountMatch ? amountMatch[1] : null,
    orderId,
    hasPendingOrder,
    hasReportedPayment
  };
}

export function tryResolveMemoryQuestion(
  message: string,
  history?: Array<{ senderType?: string; content: string }>
): string | null {
  const norm = message.toLowerCase().trim();
  const memory = extractConversationEntities(history ?? []);
  const currentEntities = extractConversationEntities(history ?? [], message);

  // 1. "Who am I and what is my order ID?" (combined query)
  if (/\bwho\s+am\s+i\b/i.test(norm) && /\b(?:order|order\s*id)\b/i.test(norm)) {
    if (memory.name && memory.orderId) {
      return `You told me your name is ${memory.name} and your order ID is ${memory.orderId}.`;
    }
  }

  // 2. "Who am I?"
  if (/\bwho\s+am\s+i\b/i.test(norm)) {
    if (memory.name) {
      return `You told me your name is ${memory.name}.`;
    }
    return "You haven't told me your name yet.";
  }

  // 3. "How much did I pay?"
  if (/\bhow\s+much\s+(?:did\s+i\s+pay|i\s+paid|was\s+i\s+charged|was\s+my\s+payment)\b/i.test(norm)) {
    if (memory.amount) {
      const amtStr = memory.amount.startsWith('₹') || memory.amount.startsWith('$') ? memory.amount : `₹${memory.amount}`;
      return `You mentioned paying ${amtStr}.`;
    }
    return "You haven't mentioned a payment amount yet.";
  }

  // 4. "What is my order ID?"
  if (/\bwhat\s+is\s+my\s+order\s*(?:id|number|#)?\b/i.test(norm)) {
    if (memory.orderId) {
      return `Your order ID is ${memory.orderId}.`;
    }
    return "You haven't shared your order ID yet.";
  }

  // 5. Customer reports pending order + payment
  if (currentEntities.hasPendingOrder && currentEntities.hasReportedPayment && !currentEntities.orderId) {
    const amtStr = currentEntities.amount
      ? (currentEntities.amount.startsWith('₹') || currentEntities.amount.startsWith('$') ? currentEntities.amount : `₹${currentEntities.amount}`)
      : 'for your order';
    return `I understand you paid ${amtStr} yesterday, but your order is still showing as pending. Could you please share your order ID so I can investigate or connect you with a support representative?`;
  }

  // 6. Customer provides order ID following a pending/payment issue
  if (currentEntities.orderId && (memory.hasPendingOrder || memory.hasReportedPayment)) {
    const amtStr = currentEntities.amount
      ? ` and payment of ${currentEntities.amount.startsWith('₹') || currentEntities.amount.startsWith('$') ? currentEntities.amount : `₹${currentEntities.amount}`}`
      : '';
    return `Thank you! I have noted your order ID ${currentEntities.orderId}${amtStr}. Would you like me to connect you with a live agent to inspect this pending order right away?`;
  }

  // 7. General follow-up on pending order + paid yesterday context
  if (
    (/\b(?:already\s+paid|paid\s+for\s+it|paid\s+yesterday)\b/i.test(norm) && memory.hasPendingOrder)
    || (/\b(?:pending order|order is pending)\b/i.test(norm) && memory.hasReportedPayment)
  ) {
    return "I understand your order is still pending after you paid yesterday. Could you please share your order ID so we can verify the payment and investigate?";
  }

  return null;
}
