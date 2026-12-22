'use strict';

const express = require('express');
const { autenticar } = require('../middlewares/auth');
const {
  getQueues,
  getQueue,
  postCancelQueue,
  postRetryQueue
} = require('../controllers/queueController');

const router = express.Router();

router.use(autenticar);
router.get('/', getQueues);
router.get('/:id', getQueue);
router.post('/:id/cancel', postCancelQueue);
router.post('/:id/retry', postRetryQueue);

module.exports = router;
