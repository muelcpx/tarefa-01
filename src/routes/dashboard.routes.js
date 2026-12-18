'use strict';

const express = require('express');
const router = express.Router();
const { autenticar } = require('../middlewares/auth');
const { getDashboard } = require('../controllers/dashboard.controller');

router.get('/', autenticar, getDashboard);

module.exports = router;