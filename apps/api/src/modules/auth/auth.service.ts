import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { randomBytes, randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';
import { inMemoryStore, seedData } from '../../storage.js';
import type { UserRecord } from '../../types.js';
import { AppError } from '../../middleware/errorHandler.js';

export function hashPassword(password: string) {
  return argon2.hash(password);
}

export function validatePasswordStrength(password: string): boolean {
  if (password.length < 10) return false;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /[0-9]/.test(password);
  return hasUpper && hasLower && hasDigit;
}

export async function registerUser(input: { name: string; email: string; password: string; role?: string }) {
  await seedData();
  const email = input.email.trim().toLowerCase();
  const user = inMemoryStore.users.find((entry) => entry.email.toLowerCase() === email);
  if (user) {
    throw new AppError('An account with this email already exists', 409);
  }

  if (input.role && input.role !== 'CUSTOMER') {
    throw new AppError('Only administrators can grant privileged roles', 403);
  }

  if (!validatePasswordStrength(input.password)) {
    throw new AppError('Password must be at least 10 characters long and contain uppercase, lowercase, and numeric characters', 400);
  }

  const passwordHash = await hashPassword(input.password);
  const now = new Date().toISOString();
  const newUser: UserRecord = {
    id: randomUUID(),
    name: input.name,
    email,
    passwordHash,
    role: 'CUSTOMER',
    status: 'ACTIVE',
    createdAt: now,
    updatedAt: now
  };

  inMemoryStore.users.push(newUser);
  return { user: sanitizeUser(newUser), token: signToken(newUser) };
}

export async function loginUser(input: { email: string; password: string }) {
  await seedData();
  const user = inMemoryStore.users.find((entry) => entry.email.toLowerCase() === input.email.toLowerCase());
  if (!user) {
    throw new AppError('Invalid email or password', 401);
  }

  if (user.status === 'SUSPENDED') {
    throw new AppError('Account has been suspended. Please contact administrator.', 403);
  }

  const valid = await argon2.verify(user.passwordHash, input.password);
  if (!valid) {
    throw new AppError('Invalid email or password', 401);
  }

  return { user: sanitizeUser(user), token: signToken(user) };
}

export async function requestPasswordReset(email: string) {
  await seedData();
  const user = inMemoryStore.users.find((entry) => entry.email.toLowerCase() === email.trim().toLowerCase());
  if (!user) {
    // Return positive confirmation to avoid user enumeration
    return { message: 'If this email exists, a password reset link has been dispatched.' };
  }

  const resetToken = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString(); // 1 hour validity

  user.resetPasswordToken = resetToken;
  user.resetPasswordExpires = expiresAt;
  user.updatedAt = new Date().toISOString();

  return {
    message: 'If this email exists, a password reset link has been dispatched.',
    // Expose resetToken in non-production for local development and testing
    ...(env.nodeEnv !== 'production' ? { resetToken } : {})
  };
}

export async function resetPassword(token: string, newPassword: string) {
  await seedData();
  const now = new Date().toISOString();
  const user = inMemoryStore.users.find(
    (entry) => entry.resetPasswordToken === token && entry.resetPasswordExpires && entry.resetPasswordExpires > now
  );

  if (!user) {
    throw new AppError('Invalid or expired password reset token', 400);
  }

  if (!validatePasswordStrength(newPassword)) {
    throw new AppError('Password must be at least 10 characters long and contain uppercase, lowercase, and numeric characters', 400);
  }

  user.passwordHash = await hashPassword(newPassword);
  user.resetPasswordToken = null;
  user.resetPasswordExpires = null;
  user.updatedAt = now;

  return { message: 'Password has been successfully updated. You may now sign in.' };
}

export function sanitizeUser(user: UserRecord) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status ?? 'ACTIVE',
    ...(user.role === 'AGENT' ? { available: user.available !== false } : {})
  };
}

export function getUserById(id: string) {
  return inMemoryStore.users.find((user) => user.id === id);
}

export function signToken(user: UserRecord) {
  return jwt.sign({ userId: user.id, email: user.email, role: user.role }, env.jwtSecret, { expiresIn: '7d' });
}
