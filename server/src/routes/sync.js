import { Router } from 'express';
import { listChanges, getDocs } from '../controllers/syncController.js';

const router = Router();
router.get('/', listChanges);
router.post('/docs', getDocs);
export default router;
