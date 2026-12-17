import express from 'express';
import request from 'supertest';

jest.mock('../../controllers/CommentReactionController', () => ({
  CommentReactionController: jest.fn().mockImplementation(() => ({
    getReactions: jest.fn((req, res) =>
      res.status(200).json({ action: 'list', id: req.params.id }),
    ),
    toggleReaction: jest.fn((req, res) =>
      res.status(200).json({ action: 'toggle', id: req.params.id }),
    ),
  })),
}));
jest.mock('../../middlewares/authMiddleware', () => ({
  requireAuth: (req: any, res: any, next: any) =>
    req.header('authorization') ? next() : res.sendStatus(401),
}));

import routes from '../commentReactionRoutes';

const app = express();
app.use('/api/comments', routes);

describe('comment reaction routes', () => {
  it('allows public reaction reads and wires the comment id to the controller', async () => {
    const response = await request(app).get('/api/comments/comment-1/reactions');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ action: 'list', id: 'comment-1' });
  });

  it('rejects unauthenticated reaction toggles and permits authenticated toggles', async () => {
    expect((await request(app).post('/api/comments/comment-1/reactions')).status).toBe(401);
    const response = await request(app)
      .post('/api/comments/comment-1/reactions')
      .set('authorization', 'Bearer test');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ action: 'toggle', id: 'comment-1' });
  });

  it('returns 404 when the reaction path has no comment id', async () => {
    expect((await request(app).get('/api/comments/reactions')).status).toBe(404);
  });
});
