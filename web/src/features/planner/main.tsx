import {createRoot} from 'react-dom/client';
import {required} from '../../dom.ts';
import {PlannerPage} from './PlannerPage.tsx';

createRoot(required('#planner-root',HTMLElement)).render(<PlannerPage printSheet={required('#print-sheet',HTMLElement)}/>);
