import { render, screen, fireEvent } from '@testing-library/react';
import App from './App';
import useMonitor from './useMonitor';

jest.mock('./useMonitor');

beforeEach(() => {
  (useMonitor as jest.MockedFunction<typeof useMonitor>).mockReturnValue({
    data: null, error: '', lastUpdate: '', isLive: false, history: [], recordings: [],
  });
});

test('opens the recordings view from the network overview', () => {
  render(<App />);
  expect(screen.getByRole('heading', { name: 'Network overview' })).toBeInTheDocument();

  const recordings = screen.getByRole('button', { name: 'Recordings' });
  fireEvent.click(recordings);

  expect(recordings).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('heading', { name: 'Anomaly recordings' })).toBeInTheDocument();
});
