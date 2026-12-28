import { Router } from 'express';
import { deleteUnchanged, listChanges, getDocs } from '../controllers/syncController.js';

const router = Router();
router.get('/', listChanges);
router.post('/docs', getDocs);
router.post('/delete', deleteUnchanged);
export default router;
