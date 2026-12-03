'use strict';

function asyncWrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function badRequest(res, message) {
  return res.status(400).json({ error: message });
}

function notFound(res, message = 'not found') {
  return res.status(404).json({ error: message });
}

module.exports = { asyncWrap, badRequest, notFound };
