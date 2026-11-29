import { HashRouter, Route } from '@solidjs/router';

function Preparing() {
  return <main style={{ padding: '16px' }}><p>準備中</p></main>;
}

export default function App() {
  return (
    <HashRouter>
      <Route path="/" component={Preparing} />
    </HashRouter>
  );
}
