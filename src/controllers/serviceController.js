import ServiceCategory from '../models/ServiceCategory.js';
import ProviderProfile from '../models/ProviderProfile.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler, ok, str, escapeRegex } from '../utils/helpers.js';
import { audit } from '../utils/audit.js';
import { publicProvider, providerQuery } from './providerController.js';

export const listServices = asyncHandler(async (req, res) => {
  const filter = { isActive: true };
  const q = str(req.query.q);
  if (q) { const re = new RegExp(escapeRegex(q), 'i'); filter.$or = [{ nameEn: re }, { nameUr: re }, { key: re }]; }
  ok(res, await ServiceCategory.find(filter).sort({ sortOrder: 1, nameEn: 1 }));
});

export const getService = asyncHandler(async (req, res) => {
  const service = await ServiceCategory.findOne({ _id: req.params.id, isActive: true });
  if (!service) throw new ApiError(404, 'Service not found');
  const profiles = await providerQuery({ category: service._id, city: str(req.query.city), area: str(req.query.area), limit: 30 });
  ok(res, { service, providers: profiles.map(publicProvider) });
});

export const createService = asyncHandler(async (req, res) => {
  const { key, nameEn, nameUr, descriptionEn, descriptionUr, icon, basePrice } = req.body;
  const s = await ServiceCategory.create({ key, nameEn, nameUr, descriptionEn, descriptionUr, icon, basePrice });
  await audit(req, 'SERVICE_CREATED', 'ServiceCategory', s._id);
  ok(res, s, undefined, 201);
});

export const updateService = asyncHandler(async (req, res) => {
  const fields = {};
  for (const k of ['nameEn', 'nameUr', 'descriptionEn', 'descriptionUr', 'icon', 'basePrice', 'isActive']) if (req.body[k] !== undefined) fields[k] = req.body[k];
  const s = await ServiceCategory.findByIdAndUpdate(req.params.id, { $set: fields }, { new: true, runValidators: true });
  if (!s) throw new ApiError(404, 'Service not found');
  await audit(req, 'SERVICE_UPDATED', 'ServiceCategory', s._id, fields);
  ok(res, s);
});
