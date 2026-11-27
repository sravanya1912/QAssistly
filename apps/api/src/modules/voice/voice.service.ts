import { addMessage, createConversation, escalateConversation, getConversationById, listConversationMessages } from '../conversations/conversation.service.js';
import { processSupportRequest } from '../ai/ai.service.js';
import { searchKnowledgeArticles } from '../knowledge/knowledge.service.js';
import { generateSupportNotes, summarizeConversation } from '../ai/summary.service.js';

export type VoiceTurnResult = {
  customerMessage: ReturnType<typeof addMessage>;
  aiMessage?: ReturnType<typeof addMessage>;
  intent: string;
  confidence: number;
  response: string;
  shouldEscalate: boolean;
  escalationReason: string | null;
  references: Array<{ title: string; category: string }>;
};

// Helper: extract Order ID from text
function extractOrderId(text: string): string | null {
  const explicitMatch = text.match(/\b(ORD[-_0-9A-Za-z]{3,20})\b/i);
  if (explicitMatch) return explicitMatch[1].toUpperCase();

  const genericMatch = text.match(/(?:order\s*(?:id|number|#)?\s*[:is\s]*|#\s*)([A-Za-z0-9\-_]{4,15})\b/i);
  if (genericMatch && /\d/.test(genericMatch[1])) return genericMatch[1].toUpperCase();

  return null;
}

export async function handleVoiceTurn(
  conversationId: string,
  transcript: string,
  userId: string
): Promise<VoiceTurnResult> {
  const conversation = getConversationById(conversationId);
  if (!conversation) {
    throw new Error('Conversation not found');
  }

  const cleanTranscript = transcript.trim();

  // 1. Record customer spoken utterance in conversation transcript with timestamp & speaker ID
  const customerMessage = addMessage({
    conversationId,
    senderType: 'CUSTOMER',
    senderId: userId,
    content: cleanTranscript,
    messageType: 'TEXT'
  });

  // 2. Fetch context from previous turns
  const previousMessages = listConversationMessages(conversationId)
    .filter((m) => m.messageType !== 'INTERNAL');
  const history = previousMessages.map(({ senderType, content }) => ({ senderType, content }));

  // 3. State Guard: If conversation is already transferred or active with an agent, do not spawn AI replies
  if (['WAITING_FOR_AGENT', 'AGENT_ACTIVE'].includes(conversation.status)) {
    const queueNotice = conversation.status === 'AGENT_ACTIVE'
      ? 'A support agent is currently assigned to your conversation. Your message has been sent to them.'
      : 'Your call is in the human support queue. An agent will connect with you shortly.';

    return {
      customerMessage,
      aiMessage: undefined,
      intent: 'HUMAN_SUPPORT',
      confidence: 1.0,
      response: queueNotice,
      shouldEscalate: true,
      escalationReason: conversation.escalationReason ?? 'In human agent queue',
      references: []
    };
  }

  // 4. Conversational Dialogue & Multi-turn Context Resolution
  const lower = cleanTranscript.toLowerCase();
  const fullConversationText = history.map((h) => h.content).join('\n');
  const detectedOrderId = extractOrderId(cleanTranscript) || extractOrderId(fullConversationText);

  // Check for explicit human agent request
  const asksForHuman = /\b(human|agent|person|representative|operator|real person|someone else|talk to someone|transfer me)\b/i.test(lower);

  // Check for resolution confirmation / gratitude
  const isResolutionThanks = /\b(thank you|thanks|that's all|thats all|all good|resolved|solved|that helped|no that's it)\b/i.test(lower) && !asksForHuman;

  // Check for order confirmation / payment deduction scenario
  const mentionsPaymentOrDeduction = /\b(payment|deducted|charged|paid|money deducted)\b/i.test(lower) || /\b(payment|deducted)\b/i.test(fullConversationText.toLowerCase());
  const mentionsMissingConfirmation = /\b(haven't received|not received|didn't get|no confirmation|missing confirmation|where is my order)\b/i.test(lower) || /\b(not received|haven't received|no confirmation)\b/i.test(fullConversationText.toLowerCase());

  let responseText = '';
  let shouldEscalateTurn = false;
  let escalationReason: string | null = null;
  let detectedIntent = 'GENERAL_QUERY';
  let references: Array<{ title: string; category: string }> = [];

  if (asksForHuman) {
    shouldEscalateTurn = true;
    escalationReason = 'Customer requested a human support agent during voice call';
    detectedIntent = 'HUMAN_HANDOFF';
    responseText = 'I am connecting you with a human support agent right now. Please hold on while an agent accepts your call.';
  } else if (isResolutionThanks) {
    detectedIntent = 'RESOLUTION_CONFIRMED';
    responseText = "You're very welcome! I'm glad I could help. If you need anything else, feel free to reach out anytime. Have a wonderful day!";
  } else if (mentionsPaymentOrDeduction && mentionsMissingConfirmation && !detectedOrderId) {
    detectedIntent = 'ORDER_CONFIRMATION_ISSUE';
    responseText = 'I understand. Your payment was deducted, but you haven\'t received an order confirmation. I can help you investigate that. Do you have your order ID?';
  } else if (detectedOrderId && (mentionsPaymentOrDeduction || mentionsMissingConfirmation || /ord/i.test(lower))) {
    detectedIntent = 'ORDER_INVESTIGATION';
    responseText = `Thank you. I'll use that order ID ${detectedOrderId} to help investigate. Let me check the available order information. QAssistly is a demonstration platform and is not connected to a live order-management database, so I cannot look up individual order records directly. Since your payment was deducted, I can connect you with our human support team right now with these details. Would you like me to connect you with an agent?`;
  } else if (/\b(yes please|yes connect me|yes transfer|connect me|yes)\b/i.test(lower) && detectedOrderId) {
    shouldEscalateTurn = true;
    escalationReason = `Customer requested live support review for order ${detectedOrderId}`;
    detectedIntent = 'HUMAN_HANDOFF';
    responseText = 'Connecting you to our support queue with your order information. An available agent will answer shortly.';
  } else {
    // 5. Standard grounded RAG & AI processing
    const aiResult = await processSupportRequest(cleanTranscript, conversation.category, history);
    detectedIntent = aiResult.intent.intent;
    references = aiResult.references;
    responseText = aiResult.response;
    shouldEscalateTurn = aiResult.shouldEscalate;
    escalationReason = aiResult.escalationReason;
  }

  conversation.detectedIntent = detectedIntent;

  let aiMessage: ReturnType<typeof addMessage> | undefined;

  // 6. Handle Escalation Handoff
  if (shouldEscalateTurn) {
    const updatedHistory = listConversationMessages(conversationId)
      .filter((m) => m.messageType !== 'INTERNAL')
      .map(({ senderType, content }) => ({ senderType, content }));

    const summaryObj = summarizeConversation(updatedHistory);
    const summaryNarrative = `Voice AI Summary: Issue: ${conversation.title}. Spoken query: "${cleanTranscript}". ${summaryObj.summary} Status: customer requested human escalation. Suggested next step: review customer details and take over call.`;

    const updated = escalateConversation(
      conversationId,
      escalationReason ?? 'Customer requested human agent via voice call',
      summaryNarrative
    );

    // Generate comprehensive internal notes with action items for the agent
    const notesContent = generateSupportNotes(
      updatedHistory,
      conversation.title,
      escalationReason ?? 'Customer requested human support'
    );

    addMessage({
      conversationId,
      senderType: 'AGENT',
      content: notesContent,
      messageType: 'INTERNAL'
    });

    aiMessage = addMessage({
      conversationId,
      senderType: 'AI',
      content: responseText || 'I am connecting you with a human support agent right now. Please hold on while an agent accepts your call.',
      messageType: 'TEXT'
    });

    addMessage({
      conversationId,
      senderType: 'SYSTEM',
      content: updated?.assignedAgentId
        ? 'A support agent has accepted your voice handoff.'
        : 'Your voice request is in the agent queue. An agent will connect shortly.',
      messageType: 'SYSTEM'
    });
  } else {
    // Standard grounded / conversational turn
    aiMessage = addMessage({
      conversationId,
      senderType: 'AI',
      content: responseText,
      messageType: 'TEXT'
    });
  }

  return {
    customerMessage,
    aiMessage,
    intent: detectedIntent,
    confidence: shouldEscalateTurn ? 1.0 : 0.9,
    response: aiMessage?.content ?? responseText,
    shouldEscalate: shouldEscalateTurn,
    escalationReason,
    references
  };
}

export function generateTelephonyTwiml(params: {
  action?: string;
  from?: string;
  to?: string;
  digits?: string;
  speechResult?: string;
}): string {
  const { action = 'menu', from = 'Unknown Caller', digits, speechResult } = params;

  if (action === 'menu') {
    if (digits === '1' || (speechResult && /support|ai|question|help/i.test(speechResult))) {
      return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Joanna">You are now speaking with the QAssistly AI voice assistant. Please ask your question after the beep.</Say>
  <Gather input="speech" action="/api/voice/telephony-webhook?action=ai-process" timeout="5" speechTimeout="auto">
    <Say voice="Polly.Joanna">Go ahead, what can I help you with today?</Say>
  </Gather>
  <Say voice="Polly.Joanna">We did not hear anything. Goodbye.</Say>
  <Hangup/>
</Response>`;
    }

    if (digits === '2' || (speechResult && /agent|human|person|representative/i.test(speechResult))) {
      const conv = createConversation({
        customerId: 'customer-1',
        title: `PSTN Phone Call from ${from}`,
        category: 'phone_call',
        channel: 'VOICE',
        status: 'WAITING_FOR_AGENT'
      });
      conv.escalationReason = `Direct telephone call from ${from}`;
      addMessage({
        conversationId: conv.id,
        senderType: 'SYSTEM',
        content: `Caller connected via telephone network (${from}). Waiting for an available agent to answer.`,
        messageType: 'SYSTEM'
      });

      return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Joanna">Connecting you to our support queue. An available agent will answer shortly. Please hold.</Say>
  <Play>https://demo.twilio.com/docs/classic.mp3</Play>
</Response>`;
    }

    if (digits === '3' || (speechResult && /hours|schedule|time/i.test(speechResult))) {
      return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Joanna">Our support hours are Monday through Friday, 9:00 AM to 5:00 PM Eastern Time, excluding public holidays. Thank you for calling QAssistly.</Say>
  <Hangup/>
</Response>`;
    }

    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Gather numDigits="1" input="dtmf speech" action="/api/voice/telephony-webhook?action=menu" timeout="7">
    <Say voice="Polly.Joanna">Welcome to QAssistly Customer Support. Press 1 to speak with our AI voice assistant. Press 2 to talk to a human support agent. Or press 3 for our operating hours.</Say>
  </Gather>
  <Say voice="Polly.Joanna">We did not receive any input. Press 1 for AI, 2 for human agent, or 3 for hours.</Say>
  <Redirect>/api/voice/telephony-webhook?action=menu</Redirect>
</Response>`;
  }

  if (action === 'ai-process') {
    const question = speechResult?.trim() ?? '';
    if (!question) {
      return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Joanna">I did not catch that. Please state your question clearly.</Say>
  <Gather input="speech" action="/api/voice/telephony-webhook?action=ai-process" timeout="5">
    <Say voice="Polly.Joanna">What is your question?</Say>
  </Gather>
  <Hangup/>
</Response>`;
    }

    const articles = searchKnowledgeArticles(question);
    let reply = 'I could not find a verified answer in our knowledge base. Press 2 to speak with an agent.';
    if (articles.length > 0) {
      reply = articles[0].content.slice(0, 300);
    }

    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Joanna">${reply.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</Say>
  <Gather numDigits="1" input="dtmf speech" action="/api/voice/telephony-webhook?action=menu" timeout="5">
    <Say voice="Polly.Joanna">If you would like to speak to a person, press 2. Otherwise you may hang up.</Say>
  </Gather>
  <Say voice="Polly.Joanna">Thank you for calling QAssistly. Goodbye.</Say>
  <Hangup/>
</Response>`;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Joanna">Thank you for calling QAssistly. Goodbye.</Say>
  <Hangup/>
</Response>`;
}
