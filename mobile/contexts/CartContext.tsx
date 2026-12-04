import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { useAuth } from './AuthContext';
import { appStorage } from '@/utils/storage';
import type { CartItem, NewCartItem } from '@/types/cart';

interface CartValue { items:CartItem[]; count:number; ready:boolean; addItem:(item:NewCartItem)=>void; removeItem:(id:string)=>void; updateItem:(id:string,patch:Partial<CartItem>)=>void; clear:()=>void; }
const CartContext=createContext<CartValue|null>(null);
const keyFor=(id?:string)=>id?`vh_cart_${id}`:'vh_cart_guest';
const same=(a:CartItem,b:NewCartItem)=>a.itemType===b.itemType&&a.productId===b.productId&&a.photographyPackageId===b.photographyPackageId&&a.comboId===b.comboId&&a.rentalFrom===b.rentalFrom&&a.rentalTo===b.rentalTo&&a.size===b.size&&a.color===b.color&&a.shootDate===b.shootDate&&a.shootTimeSlot===b.shootTimeSlot;
export function CartProvider({children}:PropsWithChildren){
  const {user}=useAuth();
  const userId=user?.id;
  const [items,setItems]=useState<CartItem[]>([]);
  const [ready,setReady]=useState(false);
  const key=keyFor(userId);
  const loadedKeyRef=useRef<string|null>(null);

  useEffect(()=>{
    let active=true;
    loadedKeyRef.current=null;
    setReady(false);
    (async()=>{
      try{
        const own=JSON.parse((await appStorage.get(key))??'[]') as CartItem[];
        const nextItems=Array.isArray(own)?[...own]:[];
        if(userId){
          const guest=JSON.parse((await appStorage.get(keyFor()))??'[]') as CartItem[];
          if(Array.isArray(guest)&&guest.length){
            for(const entry of guest){
              const found=nextItems.find(item=>same(item,entry));
              if(found)found.quantity+=entry.quantity;
              else nextItems.push(entry);
            }
            await appStorage.remove(keyFor());
          }
        }
        if(active){
          loadedKeyRef.current=key;
          setItems(nextItems);
          setReady(true);
        }
      }catch{
        if(active){
          loadedKeyRef.current=key;
          setItems([]);
          setReady(true);
        }
      }
    })();
    return()=>{active=false};
  },[key,userId]);

  useEffect(()=>{
    if(ready&&loadedKeyRef.current===key){
      void appStorage.set(key,JSON.stringify(items));
    }
  },[items,key,ready]);

  const addItem=useCallback((input:NewCartItem)=>setItems(current=>{const found=current.find(item=>same(item,input));if(found)return current.map(item=>item.id===found.id?{...item,quantity:item.quantity+(input.quantity??1)}:item);return [...current,{...input,id:`${input.itemType}_${Date.now()}_${Math.random().toString(36).slice(2,8)}`,quantity:input.quantity??1}]}),[]);
  const removeItem=useCallback((id:string)=>setItems(current=>current.filter(item=>item.id!==id)),[]);
  const updateItem=useCallback((id:string,patch:Partial<CartItem>)=>setItems(current=>current.map(item=>item.id===id?{...item,...patch}:item)),[]);
  const clear=useCallback(()=>setItems([]),[]);
  const value=useMemo(()=>({items,count:items.reduce((sum,item)=>sum+item.quantity,0),ready,addItem,removeItem,updateItem,clear}),[items,ready,addItem,removeItem,updateItem,clear]);
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}
export function useCart(){const value=useContext(CartContext);if(!value)throw new Error('useCart must be used inside CartProvider');return value}
