import httpClient from './httpClient';
import type { BackendUser, UserAddress, UserPreferences } from '@/types/auth';
export interface ProfileUpdate { fullName?:string; phone?:string; gender?:'MALE'|'FEMALE'|'OTHER'; dateOfBirth?:string; }
export type AddressInput=Omit<UserAddress,'id'>;
export interface FavoriteProductSummary {
  _id: string;
  targetType: string;
  missing?: boolean;
  name?: string;
  images?: string[];
  basePrice?: number;
  materials?: string[];
  providerId?: string | null;
  isPublic?: boolean;
}
export interface FavoriteProviderSummary {
  _id: string;
  targetType: string;
  missing?: boolean;
  businessName?: string;
  capabilities?: string[];
  media?: { logoUrl?: string | null; coverUrl?: string | null } | null;
  city?: string | null;
  rating?: { averageRating?: number; totalReviews?: number; reviewCount?: number } | null;
  isPublic?: boolean;
}
export interface FavoriteDetailsResponse {
  products: FavoriteProductSummary[];
  providers: FavoriteProviderSummary[];
}
export interface NotificationSettings {
  marketingEmail?: boolean;
  appPush?: boolean;
}
export const userApi={
  me:()=>httpClient.get<never,BackendUser>('/users/me'),
  updateProfile:(payload:ProfileUpdate)=>httpClient.patch<never,BackendUser>('/users/me',payload),
  updateAvatar:(formData:FormData)=>httpClient.patch<never,BackendUser>('/users/me/avatar',formData,{headers:{'Content-Type':'multipart/form-data'}}),
  listAddresses:()=>httpClient.get<never,UserAddress[]>('/users/me/addresses'),
  createAddress:(payload:AddressInput)=>httpClient.post<never,UserAddress>('/users/me/addresses',payload),
  updateAddress:(id:string,payload:Partial<AddressInput>)=>httpClient.patch<never,UserAddress>(`/users/me/addresses/${id}`,payload),
  removeAddress:(id:string)=>httpClient.delete(`/users/me/addresses/${id}`),
  setDefaultAddress:(id:string)=>httpClient.post<never,UserAddress>(`/users/me/addresses/${id}/default`,{}),
  favorites:()=>httpClient.get<never,FavoriteDetailsResponse>('/users/me/favorites'),
  toggleFavorite:(targetType:'PRODUCT'|'PROVIDER'|'PHOTOGRAPHER',targetId:string)=>httpClient.patch<never,BackendUser>('/users/me/favorites',{targetType,targetId}),
  getNotificationSettings:()=>httpClient.get<never,NotificationSettings>('/users/notification-settings'),
  updateNotificationSettings:(payload:NotificationSettings)=>httpClient.patch<never,NotificationSettings>('/users/notification-settings',payload),
  updatePreferences:(preferences:UserPreferences,options?:{completeOnboarding?:boolean})=>httpClient.patch<never,BackendUser>('/users/me/preferences',{
    ...(options?.completeOnboarding===undefined?{}:{hasCompletedOnboarding:options.completeOnboarding}),
    preferences,
  }),
  completeOnboarding:()=>httpClient.patch<never,BackendUser>('/users/me/preferences',{hasCompletedOnboarding:true}),
};
