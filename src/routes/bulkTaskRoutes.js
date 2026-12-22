'use strict';

const express = require('express');
const { autenticar } = require('../middlewares/auth');
const {
  postBulkCreate,
  postBulkDelete,
  patchBulkUpdate,
  postCsvImport,
  getCsvExport
} = require('../controllers/bulkTaskController');

const router = express.Router();

router.use(autenticar);
router.post('/bulk/create', postBulkCreate);
router.post('/bulk/delete', postBulkDelete);
router.patch('/bulk/update', patchBulkUpdate);
router.post('/bulk/import-csv', postCsvImport);
router.get('/bulk/export-csv', getCsvExport);

module.exports = router;
