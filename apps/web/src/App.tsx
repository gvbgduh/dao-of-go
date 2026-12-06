import { BOARD_SIZES } from '@dao-of-go/shared';

export function App() {
  return (
    <main>
      <h1>Dao of Go</h1>
      <p>Supported board sizes: {BOARD_SIZES.join(', ')}</p>
    </main>
  );
}
