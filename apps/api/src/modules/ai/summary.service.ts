export type ConversationSummary = {
  summary: string;
  keyIssues: string[];
  referenceIds: string[];
  actionItems: string[];
  generatedAt: string;
};

export function summarizeConversation(
  messages: Array<{ content: string; senderType?: string }>
): ConversationSummary {
  const validMessages = messages.filter((m) => m && m.content && m.content.trim().length > 0);
  if (validMessages.length === 0) {
    return {
      summary: 'No conversation content recorded.',
      keyIssues: [],
      referenceIds: [],
      actionItems: ['Contact customer to verify initial inquiry details.'],
      generatedAt: new Date().toISOString()
    };
  }

  const fullText = validMessages.map((m) => m.content).join('\n');
  const customerMessages = validMessages.filter((m) => m.senderType === 'CUSTOMER');
  const lastCustomerMessage = customerMessages[customerMessages.length - 1]?.content ?? '';

  // 1. Extract reference numbers (Order IDs, tracking codes, reference numbers)
  const orderIdRegex = /\b(?:ORD|order|#)?\s*([A-Za-z0-9\-]{5,20})\b/gi;
  const foundRefs = new Set<string>();
  const explicitOrderRegex = /\b(?:ORD\d+|[A-Z]{2,}\d{4,}|#\d{4,})\b/gi;

  let match: RegExpExecArray | null;
  while ((match = explicitOrderRegex.exec(fullText)) !== null) {
    foundRefs.add(match[0].toUpperCase());
  }
  while ((match = orderIdRegex.exec(fullText)) !== null) {
    const candidate = match[1].trim();
    if (/\d/.test(candidate) && /[a-zA-Z]/.test(candidate) && candidate.length >= 6) {
      foundRefs.add(candidate.toUpperCase());
    }
  }

  const referenceIds = Array.from(foundRefs);

  // 2. Identify key issues
  const keyIssues: string[] = [];
  const lower = fullText.toLowerCase();

  if (lower.includes('deduct') || lower.includes('charged') || lower.includes('payment') || lower.includes('paid')) {
    if (lower.includes('confirmation') || lower.includes('receipt') || lower.includes('not received') || lower.includes("haven't received")) {
      keyIssues.push('Payment deducted without order confirmation');
    } else {
      keyIssues.push('Payment / billing inquiry');
    }
  }
  if (lower.includes('delayed') || lower.includes('shipping') || lower.includes('tracking') || lower.includes('where is my order') || lower.includes('delivery')) {
    keyIssues.push('Order shipping / tracking inquiry');
  }
  if (lower.includes('password') || lower.includes('reset') || lower.includes('login') || lower.includes('sign in')) {
    keyIssues.push('Account password reset / authentication assistance');
  }
  if (lower.includes('refund') || lower.includes('money back') || lower.includes('return')) {
    keyIssues.push('Refund or cancellation request');
  }
  if (lower.includes('human') || lower.includes('agent') || lower.includes('person') || lower.includes('representative')) {
    keyIssues.push('Customer requested human agent escalation');
  }

  if (keyIssues.length === 0) {
    keyIssues.push('General customer inquiry');
  }

  // 3. Recommended Action Items
  const actionItems: string[] = [];
  if (referenceIds.length > 0) {
    actionItems.push(`Verify customer records and order ID ${referenceIds.join(', ')}.`);
  }
  if (keyIssues.some((k) => k.includes('Payment deducted without order confirmation'))) {
    actionItems.push('Check payment gateway transaction records to confirm successful debit.');
    actionItems.push('Resend order confirmation email or link the payment to the pending order.');
  } else if (keyIssues.some((k) => k.includes('Refund'))) {
    actionItems.push('Review transaction against retailer refund eligibility criteria.');
  } else if (keyIssues.some((k) => k.includes('password'))) {
    actionItems.push('Verify customer email and guide through secure password reset process.');
  } else {
    actionItems.push('Review recent conversation history and address customer questions.');
  }
  actionItems.push('Follow up with customer to confirm full resolution.');

  // 4. Concise narrative summary
  const topic = keyIssues[0];
  const refsStr = referenceIds.length > 0 ? ` Reference ID(s): ${referenceIds.join(', ')}.` : '';
  const latestContext = lastCustomerMessage ? ` Latest query: "${lastCustomerMessage.slice(0, 100)}".` : '';
  const narrative = `Customer contacted support regarding ${topic.toLowerCase()}.${refsStr}${latestContext}`;

  return {
    summary: narrative,
    keyIssues,
    referenceIds,
    actionItems,
    generatedAt: new Date().toISOString()
  };
}

export function generateSupportNotes(
  messages: Array<{ content: string; senderType?: string }>,
  title?: string,
  reason?: string
): string {
  const summaryData = summarizeConversation(messages);
  const sections = [
    `📌 **AI Support Notes & Context**`,
    `- **Issue Title**: ${title ?? 'Customer Conversation'}`,
    `- **Summary**: ${summaryData.summary}`,
    summaryData.referenceIds.length > 0 ? `- **Detected Reference ID**: ${summaryData.referenceIds.join(', ')}` : '',
    reason ? `- **Escalation Reason**: ${reason}` : '',
    `- **Recommended Action Items / Next Steps**:`,
    ...summaryData.actionItems.map((item, idx) => `  ${idx + 1}. ${item}`)
  ].filter(Boolean);

  return sections.join('\n');
}
