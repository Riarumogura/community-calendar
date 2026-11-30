import { render } from 'solid-js/web';
import './env'; // 未設定の値があれば起動時に例外
import './styles.css';
import App from './App';

render(() => <App />, document.getElementById('root')!);
