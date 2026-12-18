'use strict';

const express = require('express');
const router = express.Router();
const { autenticar } = require('../middlewares/auth');
const { validateCadastro, validateLogin, validatePerfil } = require('../validators');
const { postCadastro, postLogin, postLogout, getMe, putPerfil } = require('../controllers/auth.controller');

function validationMiddleware(validator) {
  return (req, res, next) => {
    const resultado = validator(req.body);
    if (resultado.errors && resultado.errors.length > 0) {
      return res.status(400).json({ erros: resultado.errors });
    }
    next();
  };
}

router.post('/cadastro', validationMiddleware(validateCadastro), postCadastro);
router.post('/login', validationMiddleware(validateLogin), postLogin);
router.post('/logout', autenticar, postLogout);
router.get('/me', autenticar, getMe);
router.put('/perfil', autenticar, validationMiddleware(validatePerfil), putPerfil);

module.exports = router;