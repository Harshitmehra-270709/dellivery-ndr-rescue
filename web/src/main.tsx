import { createRoot } from 'react-dom/client';
import { Call } from './Call';
import { Chat } from './Chat';
import { Ops } from './Ops';
import './styles.css';

const [, page, token] = location.pathname.split('/');
createRoot(document.getElementById('root')!).render(page === 'c' && token ? <Chat token={token} /> : page === 'call' && token ? <Call token={token} /> : <Ops />);
