/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { DashboardPage } from './DashboardPage';
import { api } from '../services/api';

vi.mock('../services/api', () => ({
  api: vi.fn(),
  apiUrl: () => 'http://localhost:4000',
  readToken: () => 'test-token'
}));

vi.mock('socket.io-client', () => ({
  io: () => ({ on: vi.fn(), emit: vi.fn(), disconnect: vi.fn() })
}));

describe('customer conversation dashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('shows a loading state while conversations are fetched', () => {
    vi.mocked(api).mockReturnValue(new Promise(() => undefined));
    render(<DashboardPage />);
    expect(screen.getByText('Loading conversations...')).toBeTruthy();
  });

  it('announces a conversation loading error accessibly', async () => {
    vi.mocked(api).mockRejectedValue(new Error('Service unavailable'));
    render(<DashboardPage />);
    expect((await screen.findByRole('alert')).textContent).toContain('Service unavailable');
  });

  it('renders resolved conversation with pre-existing feedback without prompting for rating again', async () => {
    const mockConv = {
      id: 'conv-test-resolved',
      title: 'Resolved billing question',
      category: 'billing',
      status: 'RESOLVED',
      updatedAt: new Date().toISOString()
    };
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path === '/api/conversations') {
        return { conversations: [mockConv] } as unknown as never;
      }
      if (path === `/api/conversations/${mockConv.id}/messages?limit=100`) {
        return { messages: [{ id: 'm1', conversationId: mockConv.id, senderType: 'CUSTOMER', content: 'Billing help', createdAt: new Date().toISOString() }] } as unknown as never;
      }
      if (path === `/api/conversations/${mockConv.id}`) {
        return { conversation: mockConv, feedback: { rating: 5, comment: 'Great job!' } } as unknown as never;
      }
      return {} as unknown as never;
    });

    render(<DashboardPage />);
    expect(await screen.findByText(/Thanks for your feedback/i)).toBeTruthy();
  });
});
