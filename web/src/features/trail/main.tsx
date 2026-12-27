import { createRoot } from 'react-dom/client';
import { required } from '../../dom.ts';
import { TrailPage } from './TrailPage.tsx';

createRoot(required('#secret-trail', HTMLElement)).render(<TrailPage />);
